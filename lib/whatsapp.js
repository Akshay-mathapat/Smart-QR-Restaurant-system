const { getSupabaseAdmin } = require("./supabase");
const { isPlaceholder } = require("./envCheck");

function formatIST(dateInput) {
  return new Date(dateInput || Date.now()).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true
  });
}

function normalizePhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return "91" + digits;
  return digits;
}

function resolveHotelOwnerPhone(hotel) {
  if (hotel?.owner_whatsapp && !isPlaceholder(hotel.owner_whatsapp)) {
    return hotel.owner_whatsapp;
  }
  // Only demo-hotel may fall back to legacy OWNER_WHATSAPP_NUMBER
  if (hotel?.slug === "demo-hotel") {
    const envPhone = process.env.OWNER_WHATSAPP_NUMBER;
    if (envPhone && !isPlaceholder(envPhone) && !envPhone.includes("XXXXXXXX")) {
      return envPhone;
    }
  }
  return "";
}

async function logMessage(entry) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return;
  try {
    await supabase.from("message_log").insert({
      hotel_id: entry.hotelId || null,
      event_type: entry.eventType,
      recipient: entry.recipient,
      provider: entry.provider,
      payload: entry.payload,
      status: entry.status,
      attempts: entry.attempts,
      provider_message_id: entry.providerMessageId || "",
      error_message: entry.errorMessage || ""
    });
  } catch (err) {
    console.error("[message_log] insert error:", err.message);
  }
}

async function sendViaMeta({ to, templateName, bodyParams, fallbackText }) {
  const phoneNumberId = process.env.META_WA_PHONE_NUMBER_ID;
  const accessToken = process.env.META_WA_ACCESS_TOKEN;
  const version = process.env.META_WA_API_VERSION || "v20.0";

  if (!phoneNumberId || !accessToken || isPlaceholder(accessToken) || isPlaceholder(phoneNumberId)) {
    throw new Error("Meta WhatsApp credentials (META_WA_PHONE_NUMBER_ID / META_WA_ACCESS_TOKEN) not configured");
  }

  const url = `https://graph.facebook.com/${version}/${phoneNumberId}/messages`;

  const body = templateName
    ? {
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: templateName,
          language: { code: "en" },
          components: [
            {
              type: "body",
              parameters: (bodyParams || []).map((val) => ({
                type: "text",
                text: String(val).slice(0, 1000)
              }))
            }
          ]
        }
      }
    : {
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: fallbackText }
      };

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });

  const data = await res.json();
  if (!res.ok) {
    const code = data?.error?.code;
    const msg = data?.error?.message || `Meta API HTTP ${res.status}`;
    const detail = data?.error?.error_data?.details || "";
    const isTemplateErr =
      code === 132001 ||
      code === 132000 ||
      code === 132012 ||
      (msg && msg.toLowerCase().includes("template"));
    const prefix = isTemplateErr
      ? `[Meta Template Error Code ${code}] Template "${templateName}" missing or not approved: `
      : `[Meta Error Code ${code || res.status}] `;
    throw new Error(`${prefix}${msg}${detail ? ` (${detail})` : ""}`);
  }
  return data?.messages?.[0]?.id || "meta_ok";
}

async function sendViaTwilio({ to, text }) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_WHATSAPP_FROM || "whatsapp:+14155238886";

  if (!sid || !token || isPlaceholder(sid) || isPlaceholder(token)) {
    throw new Error("Twilio credentials (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN) not configured");
  }

  const url = `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`;
  const form = new URLSearchParams({
    From: from,
    To: `whatsapp:+${to}`,
    Body: text
  });

  const auth = Buffer.from(`${sid}:${token}`).toString("base64");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: form.toString()
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`[Twilio Code ${data?.code || res.status}] ${data?.message || "Send failed"}`);
  }
  return data?.sid || "twilio_ok";
}

async function sendWhatsAppWithRetry({ hotelId, eventType, to, templateName, bodyParams, text }) {
  const recipient = normalizePhone(to);
  const provider = (process.env.WHATSAPP_PROVIDER || "meta").toLowerCase();

  if (!recipient) {
    await logMessage({
      hotelId,
      eventType,
      recipient: "none",
      provider,
      payload: { text, templateName, bodyParams },
      status: "SKIPPED",
      attempts: 0,
      errorMessage: "Missing recipient phone number"
    });
    return { ok: false, skipped: true, error: "Missing recipient phone number" };
  }

  const maxAttempts = 3;
  let lastError = "";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      let msgId = "";
      if (provider === "twilio") {
        msgId = await sendViaTwilio({ to: recipient, text });
      } else {
        msgId = await sendViaMeta({ to: recipient, templateName, bodyParams, fallbackText: text });
      }

      await logMessage({
        hotelId,
        eventType,
        recipient,
        provider,
        payload: { templateName, bodyParams, text },
        status: "SENT",
        attempts: attempt,
        providerMessageId: msgId
      });
      return { ok: true, id: msgId, attempts: attempt, provider };
    } catch (err) {
      lastError = err.message || String(err);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt - 1)));
      }
    }
  }

  await logMessage({
    hotelId,
    eventType,
    recipient,
    provider,
    payload: { templateName, bodyParams, text },
    status: "FAILED",
    attempts: maxAttempts,
    errorMessage: lastError
  });

  return { ok: false, error: lastError, attempts: maxAttempts, provider };
}

function buildOrderMessage(order, hotel) {
  const hotelName = hotel?.name || "Restaurant";
  const itemsText = (order.items || [])
    .map((i) => `${i.name} x ${i.qty} (₹${i.price * i.qty})`)
    .join(", ");
  const timeStr = formatIST(order.created_at);
  const noteStr = order.note ? order.note : "None";
  const gstPct = Math.round(Number(hotel?.gst_rate ?? 0.05) * 100);

  const text =
    `🍽️ *${hotelName}* — *NEW ORDER #${order.order_num || order.id}* · *Table ${order.table_num}*\n` +
    `Items: ${itemsText}\n` +
    `Subtotal: ₹${order.subtotal} | GST (${gstPct}%): ₹${order.gst} | *Total: ₹${order.total}*\n` +
    `Note: ${noteStr}\n` +
    `Time: ${timeStr}`;

  return {
    text,
    bodyParams: [
      hotelName,
      `#${order.order_num || order.id}`,
      `Table ${order.table_num}`,
      itemsText,
      `₹${order.subtotal}`,
      `₹${order.gst}`,
      `₹${order.total}`,
      noteStr,
      timeStr
    ]
  };
}

async function notifyOwnerNewOrder(order, hotel) {
  try {
    const ownerPhone = resolveHotelOwnerPhone(hotel);
    const { text, bodyParams } = buildOrderMessage(order, hotel);
    const resOwner = await sendWhatsAppWithRetry({
      hotelId: hotel?.id,
      eventType: "NEW_ORDER",
      to: ownerPhone,
      templateName: process.env.META_WA_TEMPLATE_ORDER || "gk_new_order_alert",
      bodyParams,
      text
    });

    if (order.guest_phone) {
      const hotelName = hotel?.name || "our restaurant";
      const guestText =
        `🙏 Thank you for ordering at *${hotelName}*!\n` +
        `Order #${order.order_num} for Table ${order.table_num} (Total ₹${order.total}) is received and sent to our kitchen.`;
      await sendWhatsAppWithRetry({
        hotelId: hotel?.id,
        eventType: "GUEST_CONFIRM",
        to: order.guest_phone,
        templateName: process.env.META_WA_TEMPLATE_GUEST || "gk_guest_order_confirm",
        bodyParams: [hotelName, `#${order.order_num}`, `Table ${order.table_num}`, `₹${order.total}`],
        text: guestText
      });
    }

    return resOwner;
  } catch (err) {
    console.error("[WhatsApp] notifyOwnerNewOrder error:", err.message);
    return { ok: false, error: err.message };
  }
}

async function notifyOwnerWaiterCall(tableNum, reason, hotel) {
  try {
    const ownerPhone = resolveHotelOwnerPhone(hotel);
    const hotelName = hotel?.name || "Restaurant";
    const timeStr = formatIST();
    const text = `🔔 *${hotelName}* — *WAITER CALL* · *Table ${tableNum}*\nReason: ${reason || "Need assistance"}\nTime: ${timeStr}`;
    return await sendWhatsAppWithRetry({
      hotelId: hotel?.id,
      eventType: "WAITER_CALL",
      to: ownerPhone,
      templateName: process.env.META_WA_TEMPLATE_WAITER || "gk_waiter_call_alert",
      bodyParams: [hotelName, `Table ${tableNum}`, reason || "Need assistance", timeStr],
      text
    });
  } catch (err) {
    console.error("[WhatsApp] notifyOwnerWaiterCall error:", err.message);
    return { ok: false, error: err.message };
  }
}

async function notifyOwnerPaymentRequested(tableNum, total, method, hotel) {
  try {
    const ownerPhone = resolveHotelOwnerPhone(hotel);
    const hotelName = hotel?.name || "Restaurant";
    const timeStr = formatIST();
    const text = `🧾 *${hotelName}* — *BILL / UPI PAYMENT REQUESTED* · *Table ${tableNum}*\nAmount: ₹${total} (${method || "UPI"})\nPlease verify & confirm in Kitchen/Owner dashboard.\nTime: ${timeStr}`;
    return await sendWhatsAppWithRetry({
      hotelId: hotel?.id,
      eventType: "PAYMENT_REQUESTED",
      to: ownerPhone,
      templateName: process.env.META_WA_TEMPLATE_PAID || "gk_order_paid_alert",
      bodyParams: [hotelName, `Table ${tableNum} (Verify)`, `₹${total}`, method || "UPI", timeStr],
      text
    });
  } catch (err) {
    console.error("[WhatsApp] notifyOwnerPaymentRequested error:", err.message);
    return { ok: false, error: err.message };
  }
}

async function notifyOwnerOrderPaid(tableNum, total, method, hotel) {
  try {
    const ownerPhone = resolveHotelOwnerPhone(hotel);
    const hotelName = hotel?.name || "Restaurant";
    const timeStr = formatIST();
    const text = `💳 *${hotelName}* — *ORDER PAID CONFIRMED* · *Table ${tableNum}*\nAmount: ₹${total} (${method || "UPI"})\nTime: ${timeStr}`;
    return await sendWhatsAppWithRetry({
      hotelId: hotel?.id,
      eventType: "ORDER_PAID",
      to: ownerPhone,
      templateName: process.env.META_WA_TEMPLATE_PAID || "gk_order_paid_alert",
      bodyParams: [hotelName, `Table ${tableNum}`, `₹${total}`, method || "UPI", timeStr],
      text
    });
  } catch (err) {
    console.error("[WhatsApp] notifyOwnerOrderPaid error:", err.message);
    return { ok: false, error: err.message };
  }
}

async function notifyOwnerDailySummary({ dateLabel, orderCount, revenue, topDishesText, avgRating }, hotel) {
  try {
    const ownerPhone = resolveHotelOwnerPhone(hotel);
    const hotelName = hotel?.name || "Restaurant";
    const text =
      `📊 *${hotelName} Daily Summary (${dateLabel})*\n` +
      `Orders: ${orderCount}\n` +
      `Revenue: ₹${revenue}\n` +
      `Top 5 Dishes: ${topDishesText}\n` +
      `Avg Rating: ⭐ ${avgRating}`;
    return await sendWhatsAppWithRetry({
      hotelId: hotel?.id,
      eventType: "DAILY_SUMMARY",
      to: ownerPhone,
      templateName: process.env.META_WA_TEMPLATE_SUMMARY || "gk_daily_sales_summary",
      bodyParams: [hotelName, dateLabel, String(orderCount), `₹${revenue}`, topDishesText, `${avgRating}/5`],
      text
    });
  } catch (err) {
    console.error("[WhatsApp] notifyOwnerDailySummary error:", err.message);
    return { ok: false, error: err.message };
  }
}

async function sendTestWhatsApp(hotel) {
  const ownerPhone = resolveHotelOwnerPhone(hotel);
  const hotelName = hotel?.name || "Restaurant";
  const timeStr = formatIST();
  return sendWhatsAppWithRetry({
    hotelId: hotel?.id,
    eventType: "WHATSAPP_TEST",
    to: ownerPhone,
    templateName: process.env.META_WA_TEMPLATE_WAITER || "gk_waiter_call_alert",
    bodyParams: [hotelName, "Test Table", "Smart QR WhatsApp test message", timeStr],
    text: `✅ ${hotelName} Smart QR WhatsApp test message (${timeStr})`
  });
}

module.exports = {
  resolveHotelOwnerPhone,
  notifyOwnerNewOrder,
  notifyOwnerWaiterCall,
  notifyOwnerPaymentRequested,
  notifyOwnerOrderPaid,
  notifyOwnerDailySummary,
  sendTestWhatsApp
};

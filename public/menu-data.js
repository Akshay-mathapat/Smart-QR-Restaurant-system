// Default Sample Menu Template for Smart QR Multi-Hotel System
// Used to seed Demo Hotel and optionally new hotels created in /admin

const RESTAURANT_INFO = {
  name: "Demo Hotel",
  tagline: "Family Restaurant · Veg & Non-Veg",
  address: "123 Demo Street, Demo City",
  shortAddress: "123 Demo Street, Demo City",
  hours: "11:30 AM – 11:00 PM (Daily)",
  gstRate: 0.05,
  googleReviewUrl: "",
  tablesCount: 8
};

const MENU_CATEGORIES = [
  { id: "all", label: "All Dishes", icon: "🍽️" },
  { id: "nonveg-soup", label: "Non-Veg Soup", icon: "🍲" },
  { id: "veg-soup", label: "Veg Soup", icon: "🥣" },
  { id: "veg-chinese", label: "Veg Chinese", icon: "🥡" },
  { id: "nonveg-chinese", label: "Non-Veg Chinese", icon: "🍗" },
  { id: "tandoor-breads", label: "Tandoor & Breads", icon: "🫓" },
  { id: "veg-main", label: "Veg Main Course", icon: "🥘" },
  { id: "nonveg-main", label: "Non-Veg Main Course", icon: "🍛" },
  { id: "biryani-rice", label: "Biryani & Rice", icon: "🍚" },
  { id: "beverages", label: "Beverages", icon: "🥤" }
];

const MENU_ITEMS = [
  // === NON VEGETABLE SOUP ===
  {
    id: "nvs-1",
    name: "Chicken Soup",
    category: "nonveg-soup",
    veg: false,
    price: 130,
    desc: "Classic comforting chicken broth simmered with mild spices and herbs.",
    popular: false
  },
  {
    id: "nvs-2",
    name: "Chicken Clear Soup",
    category: "nonveg-soup",
    veg: false,
    price: 130,
    desc: "A flavorful thin soup made with fresh vegetables and tender chicken.",
    popular: false
  },
  {
    id: "nvs-3",
    name: "Sweet Corn Chicken Soup",
    category: "nonveg-soup",
    veg: false,
    price: 130,
    desc: "Thick soup made with cream of corn, American corn, chicken & spices.",
    popular: true
  },
  {
    id: "nvs-4",
    name: "Chicken Manchow Soup",
    category: "nonveg-soup",
    veg: false,
    price: 130,
    desc: "Thick brown hot soup flavored with garlic, chilli, pepper & topped with fried noodles.",
    popular: true
  },
  {
    id: "nvs-5",
    name: "Hot & Sour Chicken Soup",
    category: "nonveg-soup",
    veg: false,
    price: 130,
    desc: "Spicy and tangy Indo-Chinese broth loaded with shredded chicken and veggies.",
    popular: false
  },
  {
    id: "nvs-6",
    name: "Mutton Soup",
    category: "nonveg-soup",
    veg: false,
    price: 140,
    desc: "Rich, slow-simmered mutton bone broth infused with black pepper and whole spices.",
    popular: true
  },
  {
    id: "nvs-7",
    name: "Chicken Lemon Coriander Soup",
    category: "nonveg-soup",
    veg: false,
    price: 130,
    desc: "Soup made with base of lemon coriander, mint, small cubes of cottage cheese, carrot & chicken.",
    popular: false
  },

  // === VEGETARIAN SOUP ===
  {
    id: "vs-1",
    name: "Tomato Soup",
    category: "veg-soup",
    veg: true,
    price: 90,
    desc: "Creamy roasted tomato soup served with crispy butter croutons.",
    popular: false
  },
  {
    id: "vs-2",
    name: "Veg Manchow Soup",
    category: "veg-soup",
    veg: true,
    price: 110,
    desc: "Spicy garlic-soy vegetable broth topped with crispy fried noodles.",
    popular: true
  },
  {
    id: "vs-3",
    name: "Sweet Corn Veg Soup",
    category: "veg-soup",
    veg: true,
    price: 110,
    desc: "Comforting creamy American sweet corn soup with finely diced veggies.",
    popular: false
  },

  // === VEGETARIAN CHINESE ===
  {
    id: "vc-1",
    name: "Veg Manchurian / Chilly / Garlic / 65 / Hongkong",
    category: "veg-chinese",
    veg: true,
    price: 120,
    desc: "Crispy vegetable dumplings tossed in your choice of classic Manchurian, Chilly, Garlic, 65 or Hongkong sauce.",
    popular: true
  },
  {
    id: "vc-2",
    name: "Gobi Manchurian / Chilly / Garlic / 65 / Hongkong",
    category: "veg-chinese",
    veg: true,
    price: 120,
    desc: "Our favorite crispy cauliflower florets tossed in Manchurian, Chilly, Garlic, 65 or Hongkong style.",
    popular: true
  },
  {
    id: "vc-3",
    name: "Mushroom Chilly",
    category: "veg-chinese",
    veg: true,
    price: 160,
    desc: "Batter-fried button mushrooms wok-tossed with bell peppers, onions & green chillies.",
    popular: false
  },
  {
    id: "vc-4",
    name: "Baby Corn Finger",
    category: "veg-chinese",
    veg: true,
    price: 160,
    desc: "Golden-fried crunchy baby corn fingers served with spicy Schezwan dip.",
    popular: false
  },
  {
    id: "vc-5",
    name: "Mushroom Manchurian",
    category: "veg-chinese",
    veg: true,
    price: 160,
    desc: "Juicy mushrooms tossed in classic ginger-garlic soy Manchurian glaze.",
    popular: false
  },
  {
    id: "vc-6",
    name: "Baby Corn Manchurian",
    category: "veg-chinese",
    veg: true,
    price: 160,
    desc: "Crispy baby corn wok-tossed in savory Indo-Chinese Manchurian sauce.",
    popular: false
  },
  {
    id: "vc-7",
    name: "Paneer Manchurian / Chilly / Garlic / 65",
    category: "veg-chinese",
    veg: true,
    price: 160,
    desc: "Soft cottage cheese cubes tossed in your choice of Manchurian, Chilly, Garlic or 65 style.",
    popular: true
  },
  {
    id: "vc-8",
    name: "Paneer Sauthe",
    category: "veg-chinese",
    veg: true,
    price: 200,
    desc: "Chef's special grilled cottage cheese skewers glazed in rich peanut-chilli satay sauce.",
    popular: false
  },
  {
    id: "vc-9",
    name: "Paneer Tay - Pay",
    category: "veg-chinese",
    veg: true,
    price: 180,
    desc: "House-special spicy & tangy wok-tossed paneer starter.",
    popular: false
  },
  {
    id: "vc-10",
    name: "Paneer Stylo",
    category: "veg-chinese",
    veg: true,
    price: 180,
    desc: "Signature crispy paneer strips tossed in aromatic herbs and house sauces.",
    popular: false
  },
  {
    id: "vc-11",
    name: "Paneer Schezwan",
    category: "veg-chinese",
    veg: true,
    price: 160,
    desc: "Cottage cheese cubes tossed in fiery house-made Schezwan peppercorn sauce.",
    popular: false
  },
  {
    id: "vc-12",
    name: "Babycorn Chilly",
    category: "veg-chinese",
    veg: true,
    price: 160,
    desc: "Crunchy baby corn stir-fried with green chillies, capsicum and spring onions.",
    popular: false
  },
  {
    id: "vc-13",
    name: "Babycorn Crispy",
    category: "veg-chinese",
    veg: true,
    price: 160,
    desc: "Extra-crispy batter-fried baby corn tossed in sweet & spicy glaze.",
    popular: false
  },
  {
    id: "vc-14",
    name: "Honey Chilli Potato",
    category: "veg-chinese",
    veg: true,
    price: 180,
    desc: "Crispy potato fingers glazed with golden honey, red chilli flakes and toasted sesame.",
    popular: true
  },

  // === NON-VEG CHINESE & NOODLES ===
  {
    id: "nvc-1",
    name: "Chicken Manchurian",
    category: "nonveg-chinese",
    veg: false,
    price: 240,
    desc: "Juicy boneless chicken bites tossed in classic ginger-garlic soy Manchurian sauce.",
    popular: true
  },
  {
    id: "nvc-2",
    name: "Chicken Chilly (Dry / Gravy)",
    category: "nonveg-chinese",
    veg: false,
    price: 240,
    desc: "Wok-tossed chicken with diced capsicum, onions and spicy green chillies.",
    popular: true
  },
  {
    id: "nvc-3",
    name: "Chicken Drumstick (Lollipop)",
    category: "nonveg-chinese",
    veg: false,
    price: 260,
    desc: "Crispy frenched chicken wings marinated in fiery spices, served with Schezwan chutney.",
    popular: true
  },
  {
    id: "nvc-4",
    name: "Veg Schezwan Hakka Noodles",
    category: "nonveg-chinese",
    veg: true,
    price: 150,
    desc: "Smoky wok-tossed noodles with julienned vegetables and spicy Schezwan sauce.",
    popular: false
  },
  {
    id: "nvc-5",
    name: "Chicken Hakka Noodles",
    category: "nonveg-chinese",
    veg: false,
    price: 180,
    desc: "Classic street-style stir-fried noodles with shredded chicken, egg & veggies.",
    popular: false
  },

  // === TANDOOR & INDIAN BREADS ===
  {
    id: "tb-1",
    name: "Tandoori Roti",
    category: "tandoor-breads",
    veg: true,
    price: 25,
    desc: "Crisp whole-wheat flatbread baked fresh in our clay tandoor.",
    popular: false
  },
  {
    id: "tb-2",
    name: "Butter Naan",
    category: "tandoor-breads",
    veg: true,
    price: 55,
    desc: "Soft leavened tandoori naan brushed generously with melted butter.",
    popular: true
  },
  {
    id: "tb-3",
    name: "Garlic Naan",
    category: "tandoor-breads",
    veg: true,
    price: 70,
    desc: "Fluffy tandoori naan topped with roasted minced garlic and fresh coriander.",
    popular: true
  },
  {
    id: "tb-4",
    name: "Masala Kulcha",
    category: "tandoor-breads",
    veg: true,
    price: 75,
    desc: "Stuffed spiced potato & herb flatbread baked in the tandoor.",
    popular: false
  },
  {
    id: "tb-5",
    name: "Chicken Tikka (Tandoori)",
    category: "tandoor-breads",
    veg: false,
    price: 260,
    desc: "Char-grilled boneless chicken marinated in yogurt, Kashmiri chilli & garam masala.",
    popular: true
  },

  // === VEG MAIN COURSE ===
  {
    id: "vm-1",
    name: "Paneer Kadai",
    category: "veg-main",
    veg: true,
    price: 220,
    desc: "Cottage cheese cubes cooked with roasted coriander, capsicum & rich tomato gravy.",
    popular: true
  },
  {
    id: "vm-2",
    name: "Paneer Butter Masala",
    category: "veg-main",
    veg: true,
    price: 230,
    desc: "Velvety makhani tomato-cashew gravy simmered with soft paneer cubes & butter.",
    popular: true
  },
  {
    id: "vm-3",
    name: "Veg Kolhapuri",
    category: "veg-main",
    veg: true,
    price: 190,
    desc: "Mixed seasonal vegetables in a bold, spicy Kolhapuri roasted coconut-masala.",
    popular: false
  },
  {
    id: "vm-4",
    name: "Dal Tadka",
    category: "veg-main",
    veg: true,
    price: 150,
    desc: "Yellow toor dal tempered with ghee, cumin, garlic and red chillies.",
    popular: false
  },

  // === NON-VEG MAIN COURSE ===
  {
    id: "nvm-1",
    name: "Butter Chicken",
    category: "nonveg-main",
    veg: false,
    price: 290,
    desc: "Tandoor-roasted chicken tikka simmered in rich, creamy tomato-butter gravy.",
    popular: true
  },
  {
    id: "nvm-2",
    name: "Chicken Makhanwala",
    category: "nonveg-main",
    veg: false,
    price: 280,
    desc: "Succulent boneless chicken in a mildly spiced, rich cashew and cream curry.",
    popular: false
  },
  {
    id: "nvm-3",
    name: "Chicken Malvani",
    category: "nonveg-main",
    veg: false,
    price: 270,
    desc: "Coastal-style spicy chicken curry cooked with roasted coconut and Malvani masala.",
    popular: true
  },
  {
    id: "nvm-4",
    name: "Chicken Kolhapuri",
    category: "nonveg-main",
    veg: false,
    price: 260,
    desc: "Fiery regional chicken gravy finished with toasted sesame and red chillies.",
    popular: false
  },
  {
    id: "nvm-5",
    name: "Egg Masala",
    category: "nonveg-main",
    veg: false,
    price: 160,
    desc: "Boiled eggs simmered in spiced onion-tomato masala gravy.",
    popular: false
  },

  // === BIRYANI & RICE ===
  {
    id: "br-1",
    name: "Chicken Biryani",
    category: "biryani-rice",
    veg: false,
    price: 230,
    desc: "Fragrant long-grain basmati rice dum-cooked with spiced chicken, mint & saffron.",
    popular: true
  },
  {
    id: "br-2",
    name: "Mutton Biryani",
    category: "biryani-rice",
    veg: false,
    price: 290,
    desc: "Slow-cooked tender mutton pieces layered with aromatic basmati rice and raita.",
    popular: true
  },
  {
    id: "br-3",
    name: "Paneer Biryani",
    category: "biryani-rice",
    veg: true,
    price: 200,
    desc: "Marinated paneer cubes layered with saffron basmati rice & caramelized onions.",
    popular: false
  },
  {
    id: "br-4",
    name: "Veg Biryani",
    category: "biryani-rice",
    veg: true,
    price: 180,
    desc: "Aromatic vegetable dum biryani served with cooling cucumber raita.",
    popular: false
  },
  {
    id: "br-5",
    name: "Egg Biryani",
    category: "biryani-rice",
    veg: false,
    price: 180,
    desc: "Spiced basmati biryani rice layered with masala-coated boiled eggs.",
    popular: false
  },
  {
    id: "br-6",
    name: "Jeera Rice",
    category: "biryani-rice",
    veg: true,
    price: 130,
    desc: "Steamed basmati rice tempered with aromatic cumin seeds and ghee.",
    popular: false
  },
  {
    id: "br-7",
    name: "Chicken Fried Rice",
    category: "biryani-rice",
    veg: false,
    price: 180,
    desc: "Wok-tossed rice with diced chicken, scrambled egg, spring onion & soy.",
    popular: false
  },

  // === BEVERAGES ===
  {
    id: "bv-1",
    name: "Fresh Lime Soda (Sweet / Salted)",
    category: "beverages",
    veg: true,
    price: 50,
    desc: "Chilled sparkling lemon refresher.",
    popular: false
  },
  {
    id: "bv-2",
    name: "Punjabi Lassi (Sweet)",
    category: "beverages",
    veg: true,
    price: 70,
    desc: "Thick churned yogurt drink topped with malai.",
    popular: true
  },
  {
    id: "bv-3",
    name: "Soft Drinks (Pepsi / 7Up / Mountain Dew)",
    category: "beverages",
    veg: true,
    price: 30,
    desc: "Chilled 250ml bottle.",
    popular: false
  }
];

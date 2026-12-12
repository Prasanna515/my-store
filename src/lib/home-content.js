// Home page content: hero slides, category pictures and the trust strip.
// Pictures are our own product photos in Supabase storage (bucket "product-images"),
// named by website SKU. To change a picture, put another SKU here.
const STORAGE = 'https://ivegpdowukuehycgvqbp.supabase.co/storage/v1/object/public/product-images/';
export const img = (sku) => `${STORAGE}${sku}.jpg`;

export const HERO_SLIDES = [
  {
    kicker: 'Electronics & robotics parts',
    title: 'Everything for your next build',
    text: 'Sensors, Arduino & ESP boards, motor drivers and power modules, packed and dispatched every day.',
    cta: 'Shop all parts',
    href: '#products',
    bg: 'linear-gradient(120deg,#0b1f3a 0%,#0b3d91 60%,#0b5ed7 100%)',
    images: ['D-0034', 'S-0030', 'M-0040'],
  },
  {
    kicker: 'Development boards',
    title: 'Arduino UNO, Nano & ESP8266',
    text: 'Popular boards for students, makers and projects, with USB cables available.',
    cta: 'Shop boards',
    href: '/category/development-boards',
    bg: 'linear-gradient(120deg,#1e1b4b 0%,#3730a3 60%,#6d28d9 100%)',
    images: ['D-0032', 'D-0034', 'D-0018'],
  },
  {
    kicker: 'Sensors & modules',
    title: 'Ultrasonic, IR, PIR, gas & more',
    text: 'HC-SR04, MQ-series gas sensors, PIR motion, DHT temperature, relays and displays.',
    cta: 'Shop sensors',
    href: '/category/sensors-modules',
    bg: 'linear-gradient(120deg,#042f2e 0%,#0f766e 60%,#14b8a6 100%)',
    images: ['S-0030', 'S-0075', 'S-0002'],
  },
  {
    kicker: 'Motors & drivers',
    title: 'Make it move',
    text: 'Servo, stepper, BO and DC motors with L298N, L293D and ULN2003 drivers.',
    cta: 'Shop motors',
    href: '/category/motors-drivers',
    bg: 'linear-gradient(120deg,#431407 0%,#9a3412 60%,#ea580c 100%)',
    images: ['M-0149', 'M-0040', 'M-0059'],
  },
  {
    kicker: 'Power',
    title: 'Buck, boost & battery modules',
    text: 'LM2596, MT3608, TP4056 chargers, BMS boards and 18650 holders.',
    cta: 'Shop power',
    href: '/category/power',
    bg: 'linear-gradient(120deg,#422006 0%,#a16207 60%,#eab308 100%)',
    images: ['P-0110', 'P-0126', 'P-0102'],
  },
];

// Picture for each top-level category tile (by category slug). Tiles show in this order.
export const CATEGORY_IMAGES = {
  'sensors-modules': 'S-0030',
  'development-boards': 'D-0034',
  'motors-drivers': 'M-0149',
  power: 'P-0110',
  components: 'C-0023',
  ics: 'M-0013',
};
const ORDER = Object.keys(CATEGORY_IMAGES);
export const tileRank = (slug) => (ORDER.includes(slug) ? ORDER.indexOf(slug) : 99);

// Round "popular" shortcuts to sub-categories.
export const POPULAR = [
  { slug: 'arduino', label: 'Arduino', sku: 'D-0032' },
  { slug: 'esp32-esp8266', label: 'ESP32 / ESP8266', sku: 'D-0018' },
  { slug: 'ultrasonic', label: 'Ultrasonic', sku: 'S-0030' },
  { slug: 'gas', label: 'Gas sensors', sku: 'S-0075' },
  { slug: 'motion-pir', label: 'PIR motion', sku: 'S-0002' },
  { slug: 'relay-modules', label: 'Relays', sku: 'S-0006' },
  { slug: 'displays', label: 'Displays', sku: 'S-0086' },
  { slug: 'servo-motors', label: 'Servo motors', sku: 'M-0040' },
  { slug: 'motor-driver-modules', label: 'Motor drivers', sku: 'M-0026' },
  { slug: 'geared-motors', label: 'BO motors', sku: 'M-0056' },
  { slug: 'buck-boost-converters', label: 'Buck / boost', sku: 'P-0108' },
  { slug: 'chargers', label: 'Chargers & BMS', sku: 'P-0126' },
  { slug: 'rtc-gps', label: 'RTC & GPS', sku: 'S-0091' },
  { slug: 'switches', label: 'Keypads & switches', sku: 'C-0010' },
];

// Products carry no warranty, so no warranty badge here.
export const TRUST = [
  { icon: 'truck', title: 'Daily dispatch', text: 'Orders packed & shipped every working day' },
  { icon: 'invoice', title: 'GST invoice included', text: 'Claim input credit on every order' },
  { icon: 'bolt', title: 'Free shipping ₹999+', text: 'Fast, tracked delivery across India' },
  { icon: 'shield', title: 'Secure payments', text: 'UPI, cards & net banking via Razorpay' },
];

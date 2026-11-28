export const UNITS = ["kg", "g", "liter", "ml", "piece", "dozen", "hali", "packet", "bottle", "bundle", "bag", "sack", "tin", "jar"] as const;
export const UNIT_LABELS: Record<string, string> = { hali: "hali (4 pieces)" };

export const BAZAR_CATEGORIES: { slug: string; name: string; nameBn: string }[] = [
  { slug: "meat", name: "Meat", nameBn: "মাংস" },
  { slug: "fish", name: "Fish", nameBn: "মাছ" },
  { slug: "vegetables", name: "Vegetables", nameBn: "সবজি" },
  { slug: "fruits", name: "Fruits", nameBn: "ফল" },
  { slug: "spices", name: "Spices", nameBn: "মসলা" },
  { slug: "rice-grains", name: "Rice and Grains", nameBn: "চাল ও শস্য" },
  { slug: "grocery", name: "Grocery", nameBn: "মুদি" },
  { slug: "oil-condiments", name: "Oil and Condiments", nameBn: "তেল ও মশলা" },
  { slug: "dairy", name: "Dairy", nameBn: "দুগ্ধজাত" },
  { slug: "eggs", name: "Eggs", nameBn: "ডিম" },
  { slug: "household", name: "Household Items", nameBn: "গৃহস্থালি" },
  { slug: "cleaning", name: "Cleaning Supplies", nameBn: "পরিষ্কারক" },
  { slug: "other", name: "Other", nameBn: "অন্যান্য" },
];

type Seed = [name: string, nameBn: string, unit: string];

export const BAZAR_ITEMS: Record<string, Seed[]> = {
  meat: [["Chicken", "মুরগি", "kg"], ["Beef", "গরুর মাংস", "kg"], ["Mutton", "খাসির মাংস", "kg"]],
  fish: [["Rui", "রুই", "kg"], ["Katla", "কাতলা", "kg"], ["Tilapia", "তেলাপিয়া", "kg"], ["Pangas", "পাঙ্গাস", "kg"], ["Ilish", "ইলিশ", "kg"], ["Small Fish", "ছোট মাছ", "kg"]],
  vegetables: [["Potato", "আলু", "kg"], ["Onion", "পেঁয়াজ", "kg"], ["Tomato", "টমেটো", "kg"], ["Brinjal", "বেগুন", "kg"], ["Cabbage", "বাঁধাকপি", "piece"], ["Cauliflower", "ফুলকপি", "piece"], ["Spinach", "পালং শাক", "bundle"], ["Green Chili", "কাঁচা মরিচ", "g"], ["Cucumber", "শসা", "kg"], ["Carrot", "গাজর", "kg"]],
  fruits: [["Banana", "কলা", "hali"], ["Apple", "আপেল", "kg"], ["Orange", "কমলা", "kg"]],
  spices: [["Turmeric", "হলুদ", "g"], ["Chili Powder", "মরিচ গুঁড়া", "g"], ["Coriander Powder", "ধনিয়া গুঁড়া", "g"], ["Cumin", "জিরা", "g"], ["Garlic", "রসুন", "kg"], ["Ginger", "আদা", "kg"], ["Garam Masala", "গরম মসলা", "g"]],
  "rice-grains": [["Rice", "চাল", "kg"], ["Lentils", "ডাল", "kg"], ["Flour", "আটা", "kg"]],
  grocery: [["Salt", "লবণ", "kg"], ["Sugar", "চিনি", "kg"], ["Tea", "চা পাতা", "packet"]],
  "oil-condiments": [["Soybean Oil", "সয়াবিন তেল", "liter"], ["Mustard Oil", "সরিষার তেল", "liter"]],
  dairy: [["Milk", "দুধ", "liter"]],
  eggs: [["Eggs", "ডিম", "dozen"]],
  household: [["Dishwashing Liquid", "ডিশ ওয়াশ", "bottle"], ["Detergent", "ডিটারজেন্ট", "packet"], ["Soap", "সাবান", "piece"], ["Tissue", "টিস্যু", "packet"], ["Garbage Bags", "ময়লার ব্যাগ", "packet"]],
};

export const EXPENSE_CATEGORIES = ["Electricity", "Gas", "Water", "Wi-Fi", "House Rent", "Maintenance", "Cleaning", "Furniture", "Repairs", "Other"] as const;

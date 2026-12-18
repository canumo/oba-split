// Expense categories (Splitwise-style groups) and a keyword guesser for the description.
export const CATEGORIES = [
  ['Food and drink', [
    ['groceries', 'Groceries', '🛒'], ['dining', 'Dining out', '🍽️'], ['takeaway', 'Takeaway', '🥡'],
    ['coffee', 'Coffee and snacks', '☕'], ['drinks', 'Drinks and nights out', '🍻'], ['food', 'Food and drink - other', '🍴']]],
  ['Home', [
    ['rent', 'Rent', '🏠'], ['mortgage', 'Mortgage', '🏡'], ['household', 'Household supplies', '🧻'],
    ['furniture', 'Furniture', '🛋️'], ['maintenance', 'Maintenance', '🔧'], ['pets', 'Pets', '🐾'],
    ['services', 'Services', '🧹'], ['electronics', 'Electronics', '💻'], ['home', 'Home - other', '🏘️']]],
  ['Utilities', [
    ['electricity', 'Electricity', '💡'], ['gas', 'Heat and gas', '🔥'], ['water', 'Water', '🚰'],
    ['internet', 'TV, phone and internet', '📶'], ['council', 'Council tax', '🏛️'], ['bins', 'Rubbish and cleaning', '🗑️'],
    ['utilities', 'Utilities - other', '🧾']]],
  ['Transport', [
    ['train', 'Train and bus', '🚆'], ['taxi', 'Taxi', '🚕'], ['fuel', 'Fuel', '⛽'], ['car', 'Car', '🚗'],
    ['parking', 'Parking', '🅿️'], ['flights', 'Flights', '✈️'], ['bike', 'Bike', '🚲'], ['transport', 'Transport - other', '🧭']]],
  ['Travel', [['hotel', 'Hotel and stays', '🏨'], ['activities', 'Tours and activities', '🎟️'], ['travel', 'Travel - other', '🧳']]],
  ['Entertainment', [
    ['games', 'Games', '🎮'], ['movies', 'Cinema and TV', '🎬'], ['music', 'Music and gigs', '🎵'],
    ['sports', 'Sports', '⚽'], ['subscriptions', 'Subscriptions', '🔁'], ['fun', 'Entertainment - other', '🎉']]],
  ['Life', [
    ['clothing', 'Clothing', '👕'], ['gifts', 'Gifts', '🎁'], ['health', 'Health and medical', '💊'],
    ['childcare', 'Childcare', '🧸'], ['education', 'Education', '📚'], ['insurance', 'Insurance', '🛡️'],
    ['taxes', 'Taxes', '🧮'], ['life', 'Life - other', '🌱']]],
  ['Other', [['general', 'General', '📄']]],
];

export const CAT = new Map();
for (const [group, items] of CATEGORIES) for (const [id, name, icon] of items) CAT.set(id, { id, name, icon, group });
export const catOf = id => CAT.get(id) || CAT.get('general');

const RULES = [
  ['groceries', /tesco|sainsbury|asda|morrisons|aldi|lidl|waitrose|co-?op|m&s food|iceland|ocado|grocer|supermarket|groceries|spar\b/],
  ['takeaway', /deliveroo|just ?eat|uber ?eats|takeaway|take-away|chippy|kebab|domino|papa john/],
  ['coffee', /coffee|costa|starbucks|caff[eè]|cafe|greggs|pret\b|snack|ice cream|bakery/],
  ['drinks', /\bpub\b|\bbar\b|beer|pint|wine|cocktail|drinks|club|brewdog|wetherspoon|spoons|prosecco|gin\b/],
  ['dining', /dinner|lunch|breakfast|brunch|restaurant|pizza|curry|nando|wagamama|sushi|burger|tapas|meal|bistro|steak|ramen|\binn\b|tavern|\barms\b|grill|diner|brasserie|trattoria|osteria|kitchen/],
  ['rent', /\brent\b/], ['mortgage', /mortgage/],
  ['household', /toilet roll|cleaning|washing up|household|bin bags|detergent|bleach|kitchen roll/],
  ['furniture', /ikea|sofa|furniture|desk|chair|wardrobe|mattress/],
  ['electricity', /electric|octopus|e\.?on|edf|ovo|ecotricity|bulb\b/], ['gas', /\bgas\b|heating|oil delivery/],
  ['water', /water|scottish water|thames water/], ['internet', /broadband|wifi|wi-fi|internet|virgin media|bt\b|sky\b|phone bill|mobile|ee\b|vodafone|o2\b|three\b|tv licen/],
  ['council', /council tax/], ['subscriptions', /netflix|spotify|disney|prime|apple music|youtube premium|subscription|now tv|dazn/],
  ['train', /train|rail|scotrail|lner|avanti|trainline|bus\b|coach|tube|metro|tram|underground|oyster/],
  ['taxi', /taxi|uber|bolt|lyft|cab\b|free ?now/], ['fuel', /petrol|diesel|fuel|shell|\bbp\b|esso|texaco|charging|ev charge/],
  ['parking', /parking|car park|ringgo|paybyphone/], ['car', /car hire|rental car|car rental|mot\b|tyre|car wash|toll/],
  ['flights', /flight|ryanair|easyjet|jet2|british airways|\bba\b|loganair|airline|plane|airport/],
  ['hotel', /hotel|airbnb|hostel|booking\.com|cottage|lodge|cabin|campsite|accommodation|b&b|premier inn|travelodge/],
  ['activities', /tour|tickets?|museum|zoo|aquarium|excursion|ski pass|lift pass|boat trip|entry/],
  ['movies', /cinema|film|odeon|vue\b|cineworld|movie/], ['music', /concert|gig|festival/],
  ['sports', /football|golf|gym|swim|squash|tennis|padel|climbing|bowling/], ['games', /steam|xbox|playstation|nintendo|game\b|games\b/],
  ['gifts', /gift|present|birthday|wedding|flowers/], ['clothing', /clothes|shoes|primark|zara|h&m|uniqlo|jacket/],
  ['health', /pharmacy|boots|chemist|doctor|dentist|prescription|medic/], ['pets', /vet\b|pet food|dog|cat food/],
  ['insurance', /insurance/], ['electronics', /currys|argos|apple store|laptop|phone case|charger|headphones/],
];

export function guessCategory(text) {
  const s = (text || '').toLowerCase();
  for (const [id, re] of RULES) if (re.test(s)) return id;
  return null;
}

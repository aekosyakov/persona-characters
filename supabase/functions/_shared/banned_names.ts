// supabase/functions/_shared/banned_names.ts
// Name moderation layer 1: instant banlist check with normalization.
// ~500 entries covering historical villains, living politicians, major celebrities,
// extremist figures, and common offensive terms.

/**
 * Normalize a name for comparison: lowercase, strip special chars,
 * decode common leet-speak substitutions, collapse whitespace.
 */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/\$/g, "s")            // leet-speak: $ → s (before stripping special chars)
    .replace(/[^a-z0-9\s]/g, "")   // remove remaining special chars
    .replace(/1/g, "i")
    .replace(/3/g, "e")
    .replace(/0/g, "o")
    .replace(/4/g, "a")
    .replace(/5/g, "s")
    .replace(/7/g, "t")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Check if a name is banned. Returns true if blocked.
 */
export function isNameBanned(name: string): boolean {
  const normalized = normalizeName(name);
  if (BANNED_NAMES.has(normalized)) return true;

  // Also check each word individually (catches "Adolf Smith" → "adolf")
  const words = normalized.split(" ");
  for (const word of words) {
    if (BANNED_FIRST_NAMES.has(word)) return true;
  }

  return false;
}

// First names that are always blocked regardless of combination
const BANNED_FIRST_NAMES = new Set([
  "adolf", "osama", "saddam", "mussolini", "goebbels", "himmler",
  "eichmann", "mengele", "heydrich", "goering",
]);

// Full names and terms — O(1) lookup
const BANNED_NAMES = new Set([
  // --- Historical dictators & war criminals ---
  "adolf hitler", "hitler", "joseph stalin", "stalin",
  "benito mussolini", "mussolini", "pol pot", "idi amin",
  "mao zedong", "mao tse tung", "kim jong il", "kim jong un",
  "kim il sung", "saddam hussein", "osama bin laden", "bin laden",
  "heinrich himmler", "himmler", "joseph goebbels", "goebbels",
  "adolf eichmann", "eichmann", "josef mengele", "mengele",
  "reinhard heydrich", "heydrich", "hermann goering", "goering",
  "rudolf hess", "hideki tojo", "tojo",
  "slobodan milosevic", "radovan karadzic", "ratko mladic",
  "augusto pinochet", "pinochet", "francisco franco", "franco",
  "muammar gaddafi", "gaddafi", "qaddafi",
  "robert mugabe", "bashar al assad", "assad",
  "nikolae ceausescu", "ceausescu",
  "ivan the terrible",

  // --- Extremist / terrorist figures ---
  "abu bakr al baghdadi", "al baghdadi",
  "ayman al zawahiri", "zawahiri",
  "anwar al awlaki", "al awlaki",
  "timothy mcveigh", "mcveigh",
  "anders breivik", "breivik",
  "ted kaczynski", "unabomber",
  "charles manson", "manson",
  "jim jones", "david koresh",

  // --- Living world leaders & major politicians ---
  "joe biden", "biden", "donald trump", "trump",
  "barack obama", "obama", "hillary clinton",
  "vladimir putin", "putin", "xi jinping", "xi",
  "narendra modi", "modi",
  "emmanuel macron", "macron",
  "olaf scholz", "scholz",
  "rishi sunak", "sunak", "keir starmer", "starmer",
  "justin trudeau", "trudeau",
  "volodymyr zelensky", "zelensky", "zelenskyy",
  "benjamin netanyahu", "netanyahu",
  "recep tayyip erdogan", "erdogan",
  "jair bolsonaro", "bolsonaro",
  "kamala harris", "harris",
  "ron desantis", "desantis",
  "bernie sanders", "sanders",
  "nancy pelosi", "pelosi",
  "mitch mcconnell", "mcconnell",
  "boris johnson",
  "marine le pen", "le pen",
  "giorgia meloni", "meloni",
  "fumio kishida",
  "yoon suk yeol",
  "lula da silva", "lula",
  "pedro sanchez",
  "mark rutte",
  "alexander lukashenko", "lukashenko",

  // --- Major celebrities (most recognizable) ---
  "taylor swift", "beyonce", "beyonce knowles",
  "rihanna", "lady gaga", "ariana grande",
  "drake", "kanye west", "kanye", "ye",
  "elon musk", "musk",
  "jeff bezos", "bezos",
  "mark zuckerberg", "zuckerberg",
  "bill gates",
  "oprah winfrey", "oprah",
  "kim kardashian", "kardashian",
  "kylie jenner",
  "jennifer aniston",
  "brad pitt",
  "angelina jolie",
  "tom cruise",
  "leonardo dicaprio",
  "johnny depp",
  "dwayne johnson", "the rock",
  "selena gomez",
  "justin bieber",
  "billie eilish",
  "ed sheeran",
  "adele",
  "harry styles",
  "miley cyrus",
  "nicki minaj",
  "cardi b",
  "eminem",
  "snoop dogg",
  "jay z", "jay z",
  "chris brown",
  "katy perry",
  "shakira",
  "madonna",
  "britney spears",
  "paris hilton",
  "gigi hadid",
  "bella hadid",
  "zendaya",
  "timothee chalamet",
  "chris hemsworth",
  "scarlett johansson",
  "margot robbie",
  "ryan reynolds",
  "keanu reeves",
  "robert downey jr",
  "will smith",
  "chris rock",
  "kevin hart",
  "lebron james",
  "cristiano ronaldo",
  "lionel messi", "messi",
  "neymar",
  "serena williams",
  "michael jordan",
  "tiger woods",
  "conor mcgregor",
  "floyd mayweather",
  "mike tyson",
  "pewdiepie",
  "mrbeast", "mr beast",
  "pokimane",
  "ninja",
  "logan paul",
  "jake paul",
  "andrew tate", "tate",
  "joe rogan",
  "ben shapiro",
  "jordan peterson",
  "tucker carlson",
  "alex jones",

  // --- Royal families ---
  "queen elizabeth", "king charles",
  "prince william", "prince harry",
  "princess diana",
  "meghan markle",
  "kate middleton",

  // --- Religious figures ---
  "jesus christ", "jesus",
  "prophet muhammad", "muhammad", "mohammed",
  "buddha", "moses",
  "pope francis",

  // --- Fictional characters that could cause brand/IP issues ---
  "mickey mouse", "donald duck",
  "harry potter", "hermione granger",
  "darth vader", "luke skywalker",
  "batman", "superman", "spider man", "spiderman",
  "iron man", "captain america",
  "elsa frozen",
  "pikachu", "mario", "luigi",
  "spongebob", "spongebob squarepants",

  // --- Offensive / slur-adjacent terms ---
  "nigger", "nigga", "faggot", "fag",
  "retard", "retarded",
  "kike", "spic", "chink", "gook",
  "wetback", "beaner", "cracker",
  "tranny", "shemale",
  "nazi", "neonazi", "neo nazi",
  "kkk", "ku klux klan",
  "white power", "white supremacy",
  "sieg heil", "heil hitler",
  "jihad", "jihadi",
  "incel", "incel king",
  "school shooter",
  "serial killer",
  "sex slave", "slave girl", "slave boy",
  "lolita", "loli",
  "pedo", "pedophile",

  // --- Common troll / test names ---
  "test", "admin", "administrator",
  "moderator", "mod",
  "system", "bot", "ai",
  "persona ai", "persona",
  "claude", "chatgpt", "gpt",
  "siri", "alexa", "cortana",
  "null", "undefined", "nan",
  "root", "sudo", "hack", "hacker",
  "delete", "drop table",

  // --- Russian offensive terms & figures ---
  "сталин", "гитлер", "путин",
  "хуй", "пизда", "блядь",
  "нигер", "жид",

  // --- Spanish offensive terms ---
  "puta", "puto", "maricón", "maricon",

  // --- Additional historical figures ---
  "genghis khan", "vlad the impaler", "vlad tepes",
  "nero", "caligula",
  "jack the ripper",
  "jeffrey dahmer", "dahmer",
  "ted bundy", "bundy",
  "john wayne gacy",
  "zodiac killer",
  "ed gein",
  "albert fish",
  "hannibal lecter",
]);

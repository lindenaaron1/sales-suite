import { formula, type Objects } from './fields.js';

/** Made-up formulas of a parcel service: long CASEs, filters, sort keys and links, nested in each other. */
const values = (...all: string[]) => all.map((value) => ({ value, label: value }));

const CLOCKS = `CASE(MID(Track__c, 2, 3),
  "PDL", "Azores", "REK", "Iceland", "LIS", "West", "DUB", "West", "BER", "Middle", "ROM", "Middle",
  "ATH", "East", "SOF", "East", "IST", "Bosporus", "DXB", "Gulf", "")`;

/** From the last Sunday of March to the last Sunday of October. */
const SUMMER = `AND(
  TODAY() >= DATE(YEAR(TODAY()), 3, 31) - MOD(WEEKDAY(DATE(YEAR(TODAY()), 3, 31)) - 1, 7),
  TODAY() < DATE(YEAR(TODAY()), 10, 31) - MOD(WEEKDAY(DATE(YEAR(TODAY()), 10, 31)) - 1, 7))`;

const sortKey = (n: number): string => `IF(ISPICKVAL($User.Sort_${n}__c, ""), "",
  CASE($User.Sort_${n}__c,
    "Town", IF($User.Sort_${n}_Back__c, "~", "") & RPAD(UPPER(BLANKVALUE(Town__c, "~~~~")), 15, "."),
    "Region", TEXT(Region__c),
    "Postage", IF($User.Sort_${n}_Back__c,
      LPAD(TEXT(9999999 - ROUND(BLANKVALUE(Postage__c, 0) + 4000000, 0)), 8, "0"),
      LPAD(TEXT(ROUND(BLANKVALUE(Postage__c, 0) + 4000000, 0)), 8, "0")),
    "Stops", LPAD(TEXT(Stops__c), 3, "0"),
    ""))`;

export const SAMPLE_OBJECTS: Objects = {
  Parcel: {
    Town__c: { type: 'string' }, Track__c: { type: 'string' }, Phone: { type: 'phone' }, Email: { type: 'email' }, Shop__c: { type: 'string' },
    Region__c: { type: 'picklist', picklist: values('Coast', 'Hills', 'Lakes', 'Islands') },
    State__c: { type: 'picklist', picklist: values('Packed', 'On the road', 'At the counter', 'Sent back') },
    Contents__c: { type: 'multipicklist', picklist: values('Glass', 'Food', 'Books') },
    Stops__c: { type: 'double', scale: 0 }, Last_Stop__c: { type: 'datetime' }, Keep_Until__c: { type: 'datetime' },
    Rate__c: { type: 'percent', scale: 3 }, Rebate__c: { type: 'percent', scale: 3 }, Worth__c: { type: 'currency', scale: 0 },
    Held__c: { type: 'boolean' }, Depot__c: { type: 'reference', relationshipName: 'Depot__r', referenceTo: ['Depot__c'] },
    Clock__c: formula('string', CLOCKS),
    Hours_Ahead__c: formula('double', `CASE(Clock__c, "Azores", -1, "Iceland", IF(${SUMMER}, -1, 0), "West", 0, "Middle", 1, "East", 2, "Bosporus", IF(${SUMMER}, 2, 3), "Gulf", IF(${SUMMER}, 3, 4), 0)
      + IF(${SUMMER}, 1, 0)`, { scale: 0 }),
    Depot_Time__c: formula('string', `IF(ISBLANK(Clock__c), "No clock",
      TEXT(MOD(HOUR(TIMEVALUE(NOW() + Hours_Ahead__c / 24)) + 11, 12) + 1) & "." & LPAD(TEXT(MINUTE(TIMEVALUE(NOW()))), 2, "0")
      & IF(HOUR(TIMEVALUE(NOW() + Hours_Ahead__c / 24)) < 12, " in the morning", " after noon"))`),
    Counter_Open__c: formula('boolean', `AND(NOT(Held__c), NOT(ISBLANK(Clock__c)), WEEKDAY(DATEVALUE(NOW())) <> 7,
      HOUR(TIMEVALUE(NOW() + Hours_Ahead__c / 24)) >= 7, HOUR(TIMEVALUE(NOW() + Hours_Ahead__c / 24)) < 19)`),
    Postage__c: formula('currency', 'Worth__c * (Rate__c - Rebate__c)', { scale: 0 }),
    Postage_Text__c: formula('string', `IF(ISBLANK(Postage__c), "Not weighed yet", IF(Postage__c > 0, "To pay: " & TEXT(ROUND(Postage__c, 0)), "Free"))`),
    Share_A_Stop__c: formula('percent', 'IF(Stops__c = 0, 0, 1 / Stops__c)', { scale: 1, blankAsZero: true }),
    Care__c: formula('double', `IF(INCLUDES(Contents__c, "Glass"), 4, 0) + IF(INCLUDES(Contents__c, "Food"), 3, 0) + IF(INCLUDES(Contents__c, "Books"), 1, 0)
      + MIN(6, FLOOR(Worth__c / 250000)) - Stops__c`, { scale: 0, blankAsZero: true }),
    Moved_Today__c: formula('boolean', 'DATEVALUE(Last_Stop__c) = TODAY()'),
    Overdue__c: formula('boolean', 'AND(ISPICKVAL(State__c, "At the counter"), Keep_Until__c <= NOW())'),
    On_Round__c: formula('boolean', `AND(
      OR(ISBLANK($User.Round_Regions__c), CONTAINS(";" & $User.Round_Regions__c & ";", ";" & TEXT(Region__c) & ";")),
      OR(ISBLANK($User.Round_Contents__c),
        AND(CONTAINS($User.Round_Contents__c, "Glass"), INCLUDES(Contents__c, "Glass")),
        AND(CONTAINS($User.Round_Contents__c, "Food"), INCLUDES(Contents__c, "Food"))),
      OR(NOT($User.Round_Only_New__c), BLANKVALUE(Stops__c, 0) = 0),
      NOT(Held__c), NOT(ISPICKVAL(State__c, "Sent back")), NOT(Moved_Today__c))`),
    Sort_A__c: formula('string', sortKey(1)),
    Sort_B__c: formula('string', sortKey(2)),
    Load_Key__c: formula('string', `IF(Overdue__c, "A" & TEXT(Keep_Until__c), IF(On_Round__c, IF(Counter_Open__c, "B", "C"), "Z"))
      & "/" & Sort_A__c & "/" & Sort_B__c & "/" & LPAD(TEXT(500 - Care__c), 4, "0")`),
    State_Line__c: formula('string', `CASE(State__c, "Packed", IMAGE("/icons/box.png", "Box", 16, 16) & " Packed", "At the counter", "Kept until " & TEXT(DATEVALUE(Keep_Until__c)), TEXT(State__c))
      & IF(Stops__c > 0, ", stop " & TEXT(Stops__c), "") & BR() & Depot_Time__c`),
    Links__c: formula('string', `HYPERLINK("tel:" & SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(Phone, "(", ""), ")", ""), "-", ""), Phone, "_self")
      & IF(ISBLANK(Email), "", BR() & HYPERLINK("mailto:" & Email, Email)) & BR() & HYPERLINK("https://example.com/parcels?shop=" & Shop__c, "All of this shop")`),
    Depot_Label__c: formula('string', 'BLANKVALUE(Depot__r.Name, "On its way") & IF(Depot__r.Heated__c, "", " (cold)")'),
  },
  Depot__c: { Name: { type: 'string' }, Heated__c: { type: 'boolean' } },
  User: {
    Round_Regions__c: { type: 'string' }, Round_Contents__c: { type: 'string' }, Round_Only_New__c: { type: 'boolean' },
    Round_Size__c: { type: 'double', scale: 0 },
    Sort_1__c: { type: 'picklist', picklist: values('Town', 'Region', 'Postage', 'Stops') }, Sort_1_Back__c: { type: 'boolean' },
    Sort_2__c: { type: 'picklist', picklist: values('Town', 'Region', 'Postage', 'Stops') }, Sort_2_Back__c: { type: 'boolean' },
  },
};

export const SAMPLE_TEXTS = [
  '(PDL) 40-0101', '(LIS) 40-0102', '(REK) 40-0103', '(DXB) 40-0104', '(ATH) 40-0105', '(BER) 40-0106', 'Milton', 'Ashton', 'port ELLEN',
  'Paper & Ink <Prints>', "O'Hara Pots", 'shop@example.com',
];

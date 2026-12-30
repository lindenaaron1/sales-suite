import { formula, type FieldSpec } from './fields.js';

type Kind = 'number' | 'text' | 'date' | 'datetime' | 'time' | 'boolean';

const PLACES = ['North', 'South', "O'Hara", ''];
const TOPICS = ['Glass', 'Food', 'Books'];
const list = (values: readonly string[]) => values.filter(Boolean).map((value) => ({ value, label: value }));

/** The record that the generated formulas read. */
export const THING: Readonly<Record<string, FieldSpec>> = {
  Num1__c: { type: 'double', scale: 2 }, Num2__c: { type: 'double', scale: 5 }, Whole__c: { type: 'int' },
  Pct__c: { type: 'percent', scale: 1 }, Money__c: { type: 'currency', scale: 2 },
  Text1__c: { type: 'string' }, Text2__c: { type: 'string' }, Phone: { type: 'phone' },
  Day1__c: { type: 'date' }, Day2__c: { type: 'date' }, At1__c: { type: 'datetime' }, At2__c: { type: 'datetime' },
  Clock1__c: { type: 'time' }, Clock2__c: { type: 'time' }, Yes__c: { type: 'boolean' }, No__c: { type: 'boolean' },
  Place__c: { type: 'picklist', picklist: list(PLACES) }, Topics__c: { type: 'multipicklist', picklist: list(TOPICS) },
  Zone__c: { type: 'reference', relationshipName: 'Zone__r', referenceTo: ['Zone__c'] },
  Ratio__c: formula('double', 'Num1__c / Num2__c', { scale: 4 }),
  Ratio0__c: formula('percent', 'Num1__c / Num2__c', { scale: 2, blankAsZero: true }),
  Label__c: formula('string', 'Text1__c & ": " & TEXT(Place__c)'),
  Due__c: formula('boolean', 'Day1__c <= TODAY()'),
};

export const ZONE: Readonly<Record<string, FieldSpec>> = {
  Name: { type: 'string' }, Offset__c: { type: 'double', scale: 0 }, Open__c: { type: 'boolean' },
  Next__c: formula('double', 'Offset__c + 1', { scale: 0, blankAsZero: true }),
};

const TEXT_LITERALS = ['""', '"a"', '"O\'Hara"', '" "', '"12.5"', '"2026-02-28"', '"-"', '"\\\\"', '"é"', '"2026-02-28 10:11:12"', '"10:11:12.123"'];
const NUMBER_LITERALS = ['0', '1', '2', '3', '7', '0.5', '1.25', '12', '100', '1000000', '0.0001'];

/** Writes random formulas that are correct in type, over every function that has a SQL form. */
export class FormulaWriter {
  constructor(private readonly random: () => number) {}

  write(kind: Kind, depth: number): string {
    return depth <= 0 || this.random() < 0.12 ? this.leaf(kind) : this.call(kind, depth - 1);
  }

  private pick<T>(from: readonly T[]): T {
    return from[Math.floor(this.random() * from.length)]!;
  }

  private leaf(kind: Kind): string {
    if (this.random() < 0.03) return 'NULL';
    switch (kind) {
      case 'number':
        return this.pick([...NUMBER_LITERALS, 'Num1__c', 'Num2__c', 'Whole__c', 'Pct__c', 'Money__c', 'Ratio__c', 'Ratio0__c', 'Zone__r.Offset__c', 'Zone__r.Next__c', '$User.Goal__c', 'Num1__c', 'Num2__c']);
      case 'text':
        return this.pick([...TEXT_LITERALS, 'Text1__c', 'Text2__c', 'Phone', 'Label__c', 'Zone__r.Name', '$User.City', 'TEXT(Place__c)', 'Text1__c', 'Text2__c']);
      case 'date':
        return this.pick(['Day1__c', 'Day2__c', 'TODAY()', 'DATE(2026, 2, 28)', 'Day1__c']);
      case 'datetime':
        return this.pick(['At1__c', 'At2__c', 'NOW()', 'At1__c']);
      case 'time':
        return this.pick(['Clock1__c', 'Clock2__c', 'TIMENOW()']);
      case 'boolean':
        return this.pick(['Yes__c', 'No__c', 'TRUE', 'FALSE', 'Due__c', 'Zone__r.Open__c', 'ISPICKVAL(Place__c, "North")', 'ISPICKVAL(Place__c, "")', 'INCLUDES(Topics__c, "Food")', 'ISBLANK(Place__c)', 'ISBLANK(Topics__c)']);
    }
  }

  private call(kind: Kind, depth: number): string {
    const n = (): string => this.write('number', depth);
    const t = (): string => this.write('text', depth);
    const d = (): string => this.write('date', depth);
    const at = (): string => this.write('datetime', depth);
    const c = (): string => this.write('time', depth);
    const b = (): string => this.write('boolean', depth);
    const small = (): string => (this.random() < 0.7 ? this.pick(['0', '1', '2', '3', '5', '-1', '12', '2.7']) : n());
    const any = (k: Kind): string => this.write(k, depth);
    const same = this.pick(['number', 'text', 'date', 'datetime', 'time'] as const);
    const compare = this.pick(['=', '<>', '<', '>', '<=', '>=']);
    const general = [
      () => `IF(${b()}, ${any(kind)}, ${any(kind)})`,
      ...(kind === 'boolean' ? [] : [
        () => `BLANKVALUE(${any(kind)}, ${any(kind)})`, () => `NULLVALUE(${any(kind)}, ${any(kind)})`,
        () => `CASE(${any(same)}, ${any(same)}, ${any(kind)}, ${any(same)}, ${any(kind)}, ${any(kind)})`,
        () => `CASE(Place__c, "North", ${any(kind)}, "South", ${any(kind)}, ${any(kind)})`,
        () => `CASE(WEEKDAY(${d()}), 1, ${any(kind)}, 7, ${any(kind)}, ${any(kind)})`,
      ]),
    ];
    const own: Record<Kind, (() => string)[]> = {
      number: [
        () => `(${n()} + ${n()})`, () => `(${n()} - ${n()})`, () => `(${n()} * ${n()})`, () => `(${n()} / ${n()})`, () => `-${n()}`,
        () => `(${n()} ^ ${small()})`, () => `ABS(${n()})`, () => `ROUND(${n()}, ${small()})`, () => `TRUNC(${n()}, ${small()})`,
        () => `CEILING(${n()})`, () => `FLOOR(${n()})`, () => `MCEILING(${n()})`, () => `MFLOOR(${n()})`,
        () => `MIN(${n()}, ${n()}, ${n()})`, () => `MAX(${n()}, ${n()})`, () => `MOD(${n()}, ${n()})`, () => `ROUND(SQRT(${n()}), 6)`,
        () => `ROUND(LN(${n()}), 6)`, () => `ROUND(LOG(${n()}), 6)`, () => `ROUND(EXP(${small()}), 6)`, () => `ROUND(SIN(${small()}), 6)`,
        () => `ROUND(COS(${small()}), 6)`, () => `ROUND(ATAN2(${small()}, ${small()}), 6)`, () => `ROUND(ASIN(${n()}), 6)`,
        () => `ROUND(TAN(${small()}), 6)`, () => `ROUND(ATAN(${n()}), 6)`, () => `ROUND(ACOS(${n()}), 6)`, () => `PI()`,
        () => `LEN(${t()})`, () => `FIND(${t()}, ${t()})`, () => `FIND(${t()}, ${t()}, ${small()})`, () => `VALUE(${t()})`, () => `ASCII(${t()})`,
        () => `YEAR(${d()})`, () => `MONTH(${d()})`, () => `DAY(${d()})`, () => `WEEKDAY(${d()})`, () => `DAYOFYEAR(${d()})`,
        () => `ISOWEEK(${d()})`, () => `ISOYEAR(${d()})`, () => `HOUR(${c()})`, () => `MINUTE(${c()})`, () => `SECOND(${c()})`,
        () => `MILLISECOND(${c()})`, () => `(${this.pick(['Day1__c', 'Day2__c'])} - ${d()})`, () => `(At1__c - ${at()})`, () => `(Clock1__c - ${c()})`,
        () => `UNIXTIMESTAMP(${d()})`, () => `UNIXTIMESTAMP(${at()})`, () => `UNIXTIMESTAMP(${c()})`, () => 'PICKLISTCOUNT(Topics__c)',
        () => `ROUND(DISTANCE(GEOLOCATION(${small()}, ${small()}), GEOLOCATION(${small()}, 40), "mi"), 3)`,
      ],
      text: [
        () => `(${t()} & ${t()} & ${t()})`, () => `(${this.pick(['Text1__c', '"x"'])} + ${t()})`, () => `LEFT(${t()}, ${small()})`,
        () => `RIGHT(${t()}, ${small()})`, () => `MID(${t()}, ${small()}, ${small()})`, () => `LPAD(${t()}, ${small()})`,
        () => `RPAD(${t()}, ${small()}, ${t()})`, () => `LPAD(${t()}, ${small()}, ${t()})`, () => `SUBSTITUTE(${t()}, ${t()}, ${t()})`,
        () => `TRIM(${t()})`, () => `UPPER(${t()})`, () => `LOWER(${t()})`, () => `INITCAP(${t()})`, () => `REVERSE(${t()})`, () => `CHR(${n()})`,
        () => `CASESAFEID(${t()})`, () => `TEXT(${n()})`, () => `TEXT(${d()})`, () => `TEXT(${at()})`, () => `TEXT(${c()})`,
        () => `FORMATDURATION(${n()})`, () => `FORMATDURATION(${n()}, ${b()})`, () => `FORMATDURATION(At1__c, ${at()})`, () => `FORMATDURATION(Clock1__c, ${c()})`,
      ],
      date: [
        () => `(${this.pick(['Day1__c', 'Day2__c', 'TODAY()'])} + ${n()})`, () => `(Day1__c - ${n()})`, () => `(${small()} + Day2__c)`,
        () => `DATE(${this.pick(['2024', '2026', n()])}, ${small()}, ${small()})`, () => `ADDMONTHS(${d()}, ${n()})`,
        () => `DATEVALUE(${at()})`, () => `DATEVALUE(${t()})`, () => `DATEVALUE(${d()})`,
      ],
      datetime: [
        () => `(At1__c + ${n()})`, () => `(At2__c - ${n()})`, () => `DATETIMEVALUE(${d()})`, () => `DATETIMEVALUE(${t()})`,
        () => `FROMUNIXTIME(${n()})`, () => `ADDMONTHS(${at()}, ${small()})`,
      ],
      time: [() => `(Clock1__c + ${n()})`, () => `(Clock2__c - ${n()})`, () => `TIMEVALUE(${at()})`, () => `TIMEVALUE(${t()})`],
      boolean: [
        () => `AND(${b()}, ${b()}, ${b()})`, () => `OR(${b()}, ${b()}, ${b()})`, () => `(${b()} && ${b()} || ${b()})`, () => `NOT(${b()})`,
        () => `(${any(same)} ${compare} ${any(same)})`, () => `(${any(same)} ${compare} ${any(same)})`, () => `(${b()} = ${b()})`, () => `(${b()} <> ${b()})`,
        () => `CONTAINS(${t()}, ${t()})`, () => `BEGINS(${t()}, ${t()})`, () => `ISBLANK(${any(same)})`, () => `ISNULL(${any(same)})`, () => `ISNUMBER(${t()})`,
      ],
    };
    return this.pick([...own[kind], ...own[kind], ...general])();
  }
}

export const KINDS: readonly Kind[] = ['number', 'text', 'date', 'datetime', 'time', 'boolean'];

export const RESULT: Record<Kind, 'double' | 'string' | 'date' | 'datetime' | 'time' | 'boolean'> = {
  number: 'double', text: 'string', date: 'date', datetime: 'datetime', time: 'time', boolean: 'boolean',
};

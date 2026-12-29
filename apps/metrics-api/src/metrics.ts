import { HttpError } from "./http-error.js";

export const DAY_MS = 86_400_000;

export const METRICS = {
  "users.registrations": {
    path: "/metrics-api/users/registrations",
    description: "Daily count of human user registrations (users.kind = 'human').",
  },
  "documents.created": {
    path: "/metrics-api/documents/created",
    description:
      "Daily count of new document resources. Every resources row is counted, including uploaded Blob files; pure folder Nodes have no Resource and are excluded.",
  },
} as const;

export type MetricKey = keyof typeof METRICS;

export const ACTIVATION_METRIC = {
  name: "users.activation",
  path: "/metrics-api/users/activation",
  description:
    "Daily share of new human user registrations that created or edited a file within the activation window.",
} as const;

export const SIGNUP_METHODS_METRIC = {
  name: "users.signup-methods",
  path: "/metrics-api/users/signup-methods",
  description:
    "Daily count and share of new human accounts by the method that created the account (email code, GitHub, Google, password, Discord, or unknown). It counts account creation only; signing in to an existing account with another method is not a new account.",
} as const;

export const FIRST_EDIT_METRIC = {
  name: "edits.first-24h",
  path: "/metrics-api/edits/first-24h",
  description:
    "Daily share of new human users who saved an effective edit within 24 hours after registration.",
} as const;

export const REPEAT_EDIT_METRIC = {
  name: "edits.repeat-7d",
  path: "/metrics-api/edits/repeat-7d",
  description:
    "Daily share of the first-24h editors who edited again on UTC days 1 through 7 after their first edit day.",
} as const;

export const EDIT_USERS_METRIC = {
  name: "edits.users-7d",
  path: "/metrics-api/edits/users-7d",
  description:
    "Distinct human users with an effective edit during the 7 complete UTC days ending on each bucket date.",
} as const;

export const REGISTRATION_COUNTRIES_METRIC = {
  name: "users.registrations-by-country",
  path: "/metrics-api/users/registrations-by-country",
  description:
    "Daily count and share of new human accounts by the country captured from their network location at account creation. Accounts without a country are listed as unknown and stay in the denominator.",
} as const;

export const UNKNOWN_COUNTRY = "unknown";

export const EDIT_USERS_WINDOW_DAYS = 7;

export const SIGNUP_METHODS = [
  "email",
  "github",
  "google",
  "password",
  "discord",
  "unknown",
] as const;

export type SignupMethod = (typeof SIGNUP_METHODS)[number];

export interface SignupRecord {
  readonly userId: string;
  readonly registeredAt: number;
  readonly method: SignupMethod;
  readonly countryCode: string | null;
}

export interface SignupMethodShare {
  readonly count: number;
  readonly share: number | null;
}

export type SignupMethodShares = Readonly<Record<SignupMethod, SignupMethodShare>>;

export interface SignupMethodBucket {
  readonly date: string;
  readonly total: number;
  readonly methods: SignupMethodShares;
}

export interface SignupMethodsResult {
  readonly total: number;
  readonly methods: SignupMethodShares;
  readonly buckets: readonly SignupMethodBucket[];
}

export interface CountryShare {
  readonly count: number;
  readonly share: number | null;
}

export type CountryShares = Readonly<Record<string, CountryShare>>;

export interface RegistrationCountryBucket {
  readonly date: string;
  readonly total: number;
  readonly countries: CountryShares;
}

export interface RegistrationCountriesResult {
  readonly total: number;
  readonly countries: CountryShares;
  readonly buckets: readonly RegistrationCountryBucket[];
}

export interface EditEvent {
  readonly userId: string;
  readonly at: number;
}

export interface FirstEditBucket {
  readonly date: string;
  readonly registeredUsers: number;
  readonly editedWithin24h: number;
  readonly rate: number | null;
  readonly observing: boolean;
}

export interface FirstEditResult {
  readonly registeredUsers: number;
  readonly editedWithin24h: number;
  readonly rate: number | null;
  readonly observing: boolean;
  readonly buckets: readonly FirstEditBucket[];
}

export interface RepeatEditBucket {
  readonly date: string;
  readonly first24hEditors: number;
  readonly reEditedOnDays1To7: number;
  readonly rate: number | null;
  readonly observing: boolean;
}

export interface RepeatEditResult {
  readonly first24hEditors: number;
  readonly reEditedOnDays1To7: number;
  readonly rate: number | null;
  readonly observing: boolean;
  readonly buckets: readonly RepeatEditBucket[];
}

export interface EditUsersBucket {
  readonly date: string;
  readonly users: number;
  readonly observing: boolean;
}

export interface EditUsersResult {
  readonly latestUsers: number;
  readonly latestWindowStart: string;
  readonly latestWindowEnd: string;
  readonly observing: boolean;
  readonly buckets: readonly EditUsersBucket[];
}

export interface TimeRange {
  readonly from: number;
  readonly to: number;
}

export interface DailyCount {
  /** Days since 1970-01-01 in UTC. */
  readonly day: number;
  readonly count: number;
}

export interface DailyBucket {
  readonly date: string;
  readonly count: number;
}

export interface DailyMetricResult {
  readonly total: number;
  readonly buckets: readonly DailyBucket[];
}

export interface ActivationUser {
  readonly userId: string;
  readonly registeredAt: number;
}

export interface ActivationEvent {
  readonly userId: string;
  readonly at: number;
}

export interface ActivationBucket {
  readonly date: string;
  readonly newUsers: number;
  readonly activatedUsers: number;
  readonly activationRate: number | null;
}

export interface ActivationResult {
  readonly totalNewUsers: number;
  readonly totalActivatedUsers: number;
  readonly activationRate: number | null;
  readonly buckets: readonly ActivationBucket[];
}

const EPOCH_MS = /^\d+$/u;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/u;
const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/iu;

export function parseTimeRange(query: Record<string, unknown>): TimeRange {
  const from = parseBoundary(queryValue(query, "from"), "from");
  const to = parseBoundary(queryValue(query, "to"), "to");
  if (!(from < to)) {
    throw new HttpError(400, "INVALID_TIME_RANGE", '"from" must be earlier than "to"');
  }
  return { from, to };
}

export function parseActivationWindow(query: Record<string, unknown>): number {
  const value = query.windowDays;
  if (value === undefined) return 1;
  if (typeof value !== "string" || !/^\d+$/u.test(value)) {
    throw invalidActivationWindow();
  }
  const days = Number(value);
  if (!Number.isSafeInteger(days) || days < 1 || days > 365) {
    throw invalidActivationWindow();
  }
  return days;
}

export function activationActivityRange(range: TimeRange, windowDays: number): TimeRange {
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  return { from: range.from, to: (lastDay + windowDays) * DAY_MS };
}

export function firstEditActivityRange(range: TimeRange): TimeRange {
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  return { from: range.from, to: (lastDay + 2) * DAY_MS };
}

export function repeatEditActivityRange(range: TimeRange): TimeRange {
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  return { from: range.from, to: (lastDay + 9) * DAY_MS };
}

export function editUsersActivityRange(range: TimeRange, windowDays: number): TimeRange {
  const firstDay = Math.floor(range.from / DAY_MS);
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  return {
    from: (firstDay - (windowDays - 1)) * DAY_MS,
    to: (lastDay + 1) * DAY_MS,
  };
}

function queryValue(query: Record<string, unknown>, name: string): string {
  const value = query[name];
  if (value === undefined || value === "") {
    throw new HttpError(400, "INVALID_TIME_RANGE", `Query parameter "${name}" is required`);
  }
  if (typeof value !== "string") {
    throw new HttpError(400, "INVALID_TIME_RANGE", `Query parameter "${name}" must be set once`);
  }
  return value;
}

function parseBoundary(value: string, boundary: "from" | "to"): number {
  if (EPOCH_MS.test(value)) {
    const milliseconds = Number(value);
    if (!Number.isSafeInteger(milliseconds)) {
      throw invalidBoundary(boundary);
    }
    return milliseconds;
  }
  if (DATE_ONLY.test(value)) {
    const milliseconds = Date.parse(`${value}T00:00:00.000Z`);
    if (
      !Number.isFinite(milliseconds) ||
      new Date(milliseconds).toISOString().slice(0, 10) !== value
    ) {
      throw invalidBoundary(boundary);
    }
    // A date-only "to" includes the named day, so the exclusive upper bound is the next day.
    return boundary === "to" ? milliseconds + DAY_MS : milliseconds;
  }
  if (!ISO_INSTANT.test(value)) {
    throw invalidBoundary(boundary);
  }
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) {
    throw invalidBoundary(boundary);
  }
  return milliseconds;
}

function invalidBoundary(boundary: "from" | "to"): HttpError {
  return new HttpError(
    400,
    "INVALID_TIME_RANGE",
    `Query parameter "${boundary}" must be an epoch-millisecond integer, a UTC date (YYYY-MM-DD), or an ISO 8601 timestamp with a timezone`,
  );
}

function invalidActivationWindow(): HttpError {
  return new HttpError(
    400,
    "INVALID_ACTIVATION_WINDOW",
    'Query parameter "windowDays" must be an integer between 1 and 365',
  );
}

export function buildDailyBuckets(
  range: TimeRange,
  counts: readonly DailyCount[],
): DailyMetricResult {
  const countByDay = new Map(counts.map(({ day, count }) => [day, count]));
  const firstDay = Math.floor(range.from / DAY_MS);
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  const buckets: DailyBucket[] = [];
  let total = 0;
  for (let day = firstDay; day <= lastDay; day++) {
    const count = countByDay.get(day) ?? 0;
    total += count;
    buckets.push({
      date: new Date(day * DAY_MS).toISOString().slice(0, 10),
      count,
    });
  }
  return { total, buckets };
}

export function buildActivationResult(
  range: TimeRange,
  windowDays: number,
  users: readonly ActivationUser[],
  events: readonly ActivationEvent[],
): ActivationResult {
  const firstDay = Math.floor(range.from / DAY_MS);
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  const usersByDay = new Map<number, ActivationUser[]>();
  for (const user of users) {
    const day = Math.floor(user.registeredAt / DAY_MS);
    const bucket = usersByDay.get(day);
    if (bucket) bucket.push(user);
    else usersByDay.set(day, [user]);
  }
  const eventsByUser = new Map<string, number[]>();
  for (const event of events) {
    const timestamps = eventsByUser.get(event.userId);
    if (timestamps) timestamps.push(event.at);
    else eventsByUser.set(event.userId, [event.at]);
  }
  for (const timestamps of eventsByUser.values()) {
    timestamps.sort((left, right) => left - right);
  }
  const buckets: ActivationBucket[] = [];
  let totalNewUsers = 0;
  let totalActivatedUsers = 0;
  for (let day = firstDay; day <= lastDay; day++) {
    const cohort = usersByDay.get(day) ?? [];
    const windowEnd = (day + windowDays) * DAY_MS;
    let activatedUsers = 0;
    for (const user of cohort) {
      const firstEvent = firstAtOrAfter(eventsByUser.get(user.userId), user.registeredAt);
      if (firstEvent !== undefined && firstEvent < windowEnd) activatedUsers++;
    }
    const newUsers = cohort.length;
    totalNewUsers += newUsers;
    totalActivatedUsers += activatedUsers;
    buckets.push({
      date: new Date(day * DAY_MS).toISOString().slice(0, 10),
      newUsers,
      activatedUsers,
      activationRate: newUsers === 0 ? null : activatedUsers / newUsers,
    });
  }
  return {
    totalNewUsers,
    totalActivatedUsers,
    activationRate: totalNewUsers === 0 ? null : totalActivatedUsers / totalNewUsers,
    buckets,
  };
}

export function classifySignupMethod(input: {
  readonly passwordAtCreation: boolean;
  readonly creationProvider: string | null;
  readonly email: string | null;
}): SignupMethod {
  if (input.passwordAtCreation) return "password";
  if (
    input.creationProvider === "github" ||
    input.creationProvider === "google" ||
    input.creationProvider === "discord"
  ) {
    return input.creationProvider;
  }
  if (input.email !== null) return "email";
  return "unknown";
}

export function buildSignupMethodsResult(
  range: TimeRange,
  records: readonly SignupRecord[],
): SignupMethodsResult {
  const firstDay = Math.floor(range.from / DAY_MS);
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  const countsByDay = new Map<number, Record<SignupMethod, number>>();
  const totalCounts = emptySignupMethodCounts();
  let total = 0;
  for (const record of records) {
    if (record.registeredAt < range.from || record.registeredAt >= range.to) continue;
    const day = Math.floor(record.registeredAt / DAY_MS);
    let counts = countsByDay.get(day);
    if (counts === undefined) {
      counts = emptySignupMethodCounts();
      countsByDay.set(day, counts);
    }
    counts[record.method]++;
    totalCounts[record.method]++;
    total++;
  }
  const buckets: SignupMethodBucket[] = [];
  for (let day = firstDay; day <= lastDay; day++) {
    const counts = countsByDay.get(day) ?? emptySignupMethodCounts();
    const dayTotal = signupMethodTotal(counts);
    buckets.push({
      date: isoDate(day),
      total: dayTotal,
      methods: signupMethodShares(counts, dayTotal),
    });
  }
  return {
    total,
    methods: signupMethodShares(totalCounts, total),
    buckets,
  };
}

export function buildRegistrationCountriesResult(
  range: TimeRange,
  records: readonly SignupRecord[],
): RegistrationCountriesResult {
  const firstDay = Math.floor(range.from / DAY_MS);
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  const countsByDay = new Map<number, Map<string, number>>();
  const totalCounts = new Map<string, number>();
  let total = 0;
  for (const record of records) {
    if (record.registeredAt < range.from || record.registeredAt >= range.to) continue;
    const code = record.countryCode ?? UNKNOWN_COUNTRY;
    const day = Math.floor(record.registeredAt / DAY_MS);
    let counts = countsByDay.get(day);
    if (counts === undefined) {
      counts = new Map();
      countsByDay.set(day, counts);
    }
    counts.set(code, (counts.get(code) ?? 0) + 1);
    totalCounts.set(code, (totalCounts.get(code) ?? 0) + 1);
    total++;
  }
  const buckets: RegistrationCountryBucket[] = [];
  for (let day = firstDay; day <= lastDay; day++) {
    const counts = countsByDay.get(day) ?? new Map<string, number>();
    let dayTotal = 0;
    for (const count of counts.values()) dayTotal += count;
    buckets.push({
      date: isoDate(day),
      total: dayTotal,
      countries: countryShares(counts, dayTotal),
    });
  }
  return {
    total,
    countries: countryShares(totalCounts, total),
    buckets,
  };
}

export function buildFirstEditResult(
  range: TimeRange,
  users: readonly ActivationUser[],
  events: readonly EditEvent[],
  now: number,
): FirstEditResult {
  const firstDay = Math.floor(range.from / DAY_MS);
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  const usersByDay = groupUsersByRegistrationDay(range, users);
  const timestampsByUser = groupEditEventTimes(events);
  const buckets: FirstEditBucket[] = [];
  let totalUsers = 0;
  let totalEdited = 0;
  let observing = false;
  for (let day = firstDay; day <= lastDay; day++) {
    const cohort = usersByDay.get(day) ?? [];
    let editedWithin24h = 0;
    let dayObserving = false;
    for (const user of cohort) {
      if (user.registeredAt + DAY_MS > now) dayObserving = true;
      const firstEdit = firstAtOrAfter(timestampsByUser.get(user.userId), user.registeredAt);
      if (firstEdit !== undefined && firstEdit < user.registeredAt + DAY_MS) editedWithin24h++;
    }
    const registeredUsers = cohort.length;
    totalUsers += registeredUsers;
    totalEdited += editedWithin24h;
    observing ||= dayObserving;
    buckets.push({
      date: isoDate(day),
      registeredUsers,
      editedWithin24h,
      rate: ratio(editedWithin24h, registeredUsers),
      observing: dayObserving,
    });
  }
  return {
    registeredUsers: totalUsers,
    editedWithin24h: totalEdited,
    rate: ratio(totalEdited, totalUsers),
    observing,
    buckets,
  };
}

export function buildRepeatEditResult(
  range: TimeRange,
  users: readonly ActivationUser[],
  events: readonly EditEvent[],
  now: number,
): RepeatEditResult {
  const firstDay = Math.floor(range.from / DAY_MS);
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  const usersByDay = groupUsersByRegistrationDay(range, users);
  const timestampsByUser = groupEditEventTimes(events);
  const buckets: RepeatEditBucket[] = [];
  let totalEditors = 0;
  let totalRepeated = 0;
  let observing = false;
  for (let day = firstDay; day <= lastDay; day++) {
    const cohort = usersByDay.get(day) ?? [];
    let first24hEditors = 0;
    let reEdited = 0;
    let dayObserving = false;
    for (const user of cohort) {
      if (user.registeredAt + DAY_MS > now) dayObserving = true;
      const timestamps = timestampsByUser.get(user.userId);
      const firstEdit = firstAtOrAfter(timestamps, user.registeredAt);
      if (firstEdit === undefined || firstEdit >= user.registeredAt + DAY_MS) continue;
      first24hEditors++;
      const firstEditDay = Math.floor(firstEdit / DAY_MS);
      const reEditWindowStart = (firstEditDay + 1) * DAY_MS;
      const reEditWindowEnd = (firstEditDay + 8) * DAY_MS;
      if (reEditWindowEnd > now) dayObserving = true;
      const repeatEdit = firstAtOrAfter(timestamps, reEditWindowStart);
      if (repeatEdit !== undefined && repeatEdit < reEditWindowEnd) reEdited++;
    }
    totalEditors += first24hEditors;
    totalRepeated += reEdited;
    observing ||= dayObserving;
    buckets.push({
      date: isoDate(day),
      first24hEditors,
      reEditedOnDays1To7: reEdited,
      rate: ratio(reEdited, first24hEditors),
      observing: dayObserving,
    });
  }
  return {
    first24hEditors: totalEditors,
    reEditedOnDays1To7: totalRepeated,
    rate: ratio(totalRepeated, totalEditors),
    observing,
    buckets,
  };
}

export function buildEditUsersResult(
  range: TimeRange,
  windowDays: number,
  events: readonly EditEvent[],
  now: number,
): EditUsersResult {
  const firstDay = Math.floor(range.from / DAY_MS);
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  const usersByDay = new Map<number, Set<string>>();
  for (const event of events) {
    const day = Math.floor(event.at / DAY_MS);
    let users = usersByDay.get(day);
    if (users === undefined) {
      users = new Set();
      usersByDay.set(day, users);
    }
    users.add(event.userId);
  }
  const buckets: EditUsersBucket[] = [];
  let latestUsers = 0;
  let latestObserving = false;
  for (let day = firstDay; day <= lastDay; day++) {
    const users = new Set<string>();
    for (let offset = 0; offset < windowDays; offset++) {
      for (const userId of usersByDay.get(day - offset) ?? []) users.add(userId);
    }
    const observing = (day + 1) * DAY_MS > now;
    if (day === lastDay) {
      latestUsers = users.size;
      latestObserving = observing;
    }
    buckets.push({ date: isoDate(day), users: users.size, observing });
  }
  return {
    latestUsers,
    latestWindowStart: isoDate(lastDay - windowDays + 1),
    latestWindowEnd: isoDate(lastDay),
    observing: latestObserving,
    buckets,
  };
}

function countryShares(
  counts: ReadonlyMap<string, number>,
  total: number,
): CountryShares {
  const codes = [...counts.keys()].filter((code) => code !== UNKNOWN_COUNTRY).sort();
  const keys = [...codes, UNKNOWN_COUNTRY];
  const shares: Record<string, CountryShare> = {};
  for (const code of keys) {
    const count = counts.get(code) ?? 0;
    shares[code] = { count, share: total === 0 ? null : count / total };
  }
  return shares;
}

function emptySignupMethodCounts(): Record<SignupMethod, number> {
  return { email: 0, github: 0, google: 0, password: 0, discord: 0, unknown: 0 };
}

function signupMethodTotal(counts: Readonly<Record<SignupMethod, number>>): number {
  let total = 0;
  for (const method of SIGNUP_METHODS) total += counts[method];
  return total;
}

function signupMethodShares(
  counts: Readonly<Record<SignupMethod, number>>,
  total: number,
): SignupMethodShares {
  const empty = signupMethodTotal(counts) === 0;
  const shares = {} as Record<SignupMethod, SignupMethodShare>;
  for (const method of SIGNUP_METHODS) {
    shares[method] = {
      count: counts[method],
      share: empty ? null : counts[method] / total,
    };
  }
  return shares;
}

function groupUsersByRegistrationDay(
  range: TimeRange,
  users: readonly ActivationUser[],
): Map<number, ActivationUser[]> {
  const usersByDay = new Map<number, ActivationUser[]>();
  for (const user of users) {
    if (user.registeredAt < range.from || user.registeredAt >= range.to) continue;
    const day = Math.floor(user.registeredAt / DAY_MS);
    const bucket = usersByDay.get(day);
    if (bucket) bucket.push(user);
    else usersByDay.set(day, [user]);
  }
  return usersByDay;
}

function groupEditEventTimes(events: readonly EditEvent[]): Map<string, number[]> {
  const timestampsByUser = new Map<string, number[]>();
  for (const event of events) {
    const timestamps = timestampsByUser.get(event.userId);
    if (timestamps) timestamps.push(event.at);
    else timestampsByUser.set(event.userId, [event.at]);
  }
  for (const timestamps of timestampsByUser.values()) {
    timestamps.sort((left, right) => left - right);
  }
  return timestampsByUser;
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function isoDate(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

function firstAtOrAfter(timestamps: readonly number[] | undefined, at: number): number | undefined {
  if (timestamps === undefined) return undefined;
  let low = 0;
  let high = timestamps.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (timestamps[middle]! < at) low = middle + 1;
    else high = middle;
  }
  return timestamps[low];
}

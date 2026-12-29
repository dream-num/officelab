import { describe, expect, it } from "vitest";
import {
  buildEditUsersResult,
  buildFirstEditResult,
  buildRegistrationCountriesResult,
  buildRepeatEditResult,
  buildSignupMethodsResult,
  classifySignupMethod,
  DAY_MS,
  editUsersActivityRange,
  firstEditActivityRange,
  repeatEditActivityRange,
} from "../src/metrics.js";

const range = {
  from: Date.parse("2026-01-02T00:00:00.000Z"),
  to: Date.parse("2026-01-03T00:00:00.000Z"),
};

describe("classifySignupMethod", () => {
  it("prefers the credential created with the account, then the provider, then email", () => {
    expect(
      classifySignupMethod({
        passwordAtCreation: true,
        creationProvider: "github",
        email: "user@example.com",
      }),
    ).toBe("password");
    expect(
      classifySignupMethod({
        passwordAtCreation: false,
        creationProvider: "google",
        email: "user@example.com",
      }),
    ).toBe("google");
    expect(
      classifySignupMethod({
        passwordAtCreation: false,
        creationProvider: null,
        email: "user@example.com",
      }),
    ).toBe("email");
    expect(
      classifySignupMethod({
        passwordAtCreation: false,
        creationProvider: null,
        email: null,
      }),
    ).toBe("unknown");
  });
});

describe("buildSignupMethodsResult", () => {
  it("counts accounts by creation method with explicit shares and fills empty days", () => {
    const result = buildSignupMethodsResult(
      {
        from: Date.parse("2026-01-01T00:00:00.000Z"),
        to: Date.parse("2026-01-03T00:00:00.000Z"),
      },
      [
        { userId: "email", registeredAt: Date.parse("2026-01-01T10:00:00.000Z"), method: "email", countryCode: null },
        {
          userId: "github",
          registeredAt: Date.parse("2026-01-01T11:00:00.000Z"),
          method: "github", countryCode: null,
        },
        {
          userId: "google",
          registeredAt: Date.parse("2026-01-02T10:00:00.000Z"),
          method: "google", countryCode: null,
        },
        {
          userId: "outside",
          registeredAt: Date.parse("2026-01-03T00:00:00.000Z"),
          method: "email", countryCode: null,
        },
      ],
    );
    expect(result.total).toBe(3);
    expect(result.methods).toEqual({
      email: { count: 1, share: 1 / 3 },
      github: { count: 1, share: 1 / 3 },
      google: { count: 1, share: 1 / 3 },
      password: { count: 0, share: 0 },
      discord: { count: 0, share: 0 },
      unknown: { count: 0, share: 0 },
    });
    expect(result.buckets).toEqual([
      {
        date: "2026-01-01",
        total: 2,
        methods: {
          email: { count: 1, share: 0.5 },
          github: { count: 1, share: 0.5 },
          google: { count: 0, share: 0 },
          password: { count: 0, share: 0 },
          discord: { count: 0, share: 0 },
          unknown: { count: 0, share: 0 },
        },
      },
      {
        date: "2026-01-02",
        total: 1,
        methods: {
          email: { count: 0, share: 0 },
          github: { count: 0, share: 0 },
          google: { count: 1, share: 1 },
          password: { count: 0, share: 0 },
          discord: { count: 0, share: 0 },
          unknown: { count: 0, share: 0 },
        },
      },
    ]);
  });

  it("returns null shares when a bucket has no accounts", () => {
    expect(
      buildSignupMethodsResult(
        {
          from: Date.parse("2026-01-03T00:00:00.000Z"),
          to: Date.parse("2026-01-04T00:00:00.000Z"),
        },
        [],
      ),
    ).toEqual({
      total: 0,
      methods: {
        email: { count: 0, share: null },
        github: { count: 0, share: null },
        google: { count: 0, share: null },
        password: { count: 0, share: null },
        discord: { count: 0, share: null },
        unknown: { count: 0, share: null },
      },
      buckets: [
        {
          date: "2026-01-03",
          total: 0,
          methods: {
            email: { count: 0, share: null },
            github: { count: 0, share: null },
            google: { count: 0, share: null },
            password: { count: 0, share: null },
            discord: { count: 0, share: null },
            unknown: { count: 0, share: null },
          },
        },
      ],
    });
  });
});

describe("buildRegistrationCountriesResult", () => {
  it("groups accounts by country and lists unknown in the denominator", () => {
    const result = buildRegistrationCountriesResult(
      {
        from: Date.parse("2026-01-01T00:00:00.000Z"),
        to: Date.parse("2026-01-03T00:00:00.000Z"),
      },
      [
        { userId: "a", registeredAt: Date.parse("2026-01-01T10:00:00.000Z"), method: "email", countryCode: "CN" },
        { userId: "b", registeredAt: Date.parse("2026-01-01T11:00:00.000Z"), method: "github", countryCode: "US" },
        { userId: "c", registeredAt: Date.parse("2026-01-02T10:00:00.000Z"), method: "google", countryCode: null },
        { userId: "d", registeredAt: Date.parse("2026-01-03T00:00:00.000Z"), method: "email", countryCode: "CN" },
      ],
    );
    expect(result.total).toBe(3);
    expect(result.countries).toEqual({
      CN: { count: 1, share: 1 / 3 },
      US: { count: 1, share: 1 / 3 },
      unknown: { count: 1, share: 1 / 3 },
    });
    expect(result.buckets).toEqual([
      {
        date: "2026-01-01",
        total: 2,
        countries: {
          CN: { count: 1, share: 0.5 },
          US: { count: 1, share: 0.5 },
          unknown: { count: 0, share: 0 },
        },
      },
      {
        date: "2026-01-02",
        total: 1,
        countries: {
          unknown: { count: 1, share: 1 },
        },
      },
    ]);
  });

  it("returns null shares for an empty day", () => {
    expect(
      buildRegistrationCountriesResult(
        {
          from: Date.parse("2026-01-03T00:00:00.000Z"),
          to: Date.parse("2026-01-04T00:00:00.000Z"),
        },
        [],
      ),
    ).toEqual({
      total: 0,
      countries: { unknown: { count: 0, share: null } },
      buckets: [
        {
          date: "2026-01-03",
          total: 0,
          countries: { unknown: { count: 0, share: null } },
        },
      ],
    });
  });
});

describe("buildFirstEditResult", () => {
  const users = [
    { userId: "within", registeredAt: Date.parse("2026-01-02T10:00:00.000Z") },
    { userId: "late", registeredAt: Date.parse("2026-01-02T05:00:00.000Z") },
    { userId: "none", registeredAt: Date.parse("2026-01-02T06:00:00.000Z") },
  ];
  const events = [
    { userId: "within", at: Date.parse("2026-01-03T09:59:59.999Z") },
    { userId: "late", at: Date.parse("2026-01-03T05:00:00.000Z") },
  ];

  it("measures the 24h window from each registration timestamp", () => {
    expect(
      buildFirstEditResult(
        {
          from: Date.parse("2026-01-02T00:00:00.000Z"),
          to: Date.parse("2026-01-03T00:00:00.000Z"),
        },
        users,
        events,
        Date.parse("2026-01-10T00:00:00.000Z"),
      ),
    ).toEqual({
      registeredUsers: 3,
      editedWithin24h: 1,
      rate: 1 / 3,
      observing: false,
      buckets: [
        {
          date: "2026-01-02",
          registeredUsers: 3,
          editedWithin24h: 1,
          rate: 1 / 3,
          observing: false,
        },
      ],
    });
  });

  it("marks a cohort as observing until every 24h window has elapsed", () => {
    const result = buildFirstEditResult(
      {
        from: Date.parse("2026-01-02T00:00:00.000Z"),
        to: Date.parse("2026-01-03T00:00:00.000Z"),
      },
      users,
      events,
      Date.parse("2026-01-03T05:00:00.000Z"),
    );
    expect(result.observing).toBe(true);
    expect(result.buckets[0]?.observing).toBe(true);
  });
});

describe("buildRepeatEditResult", () => {
  it("counts re-edits on UTC days 1 through 7 after the first edit day", () => {
    const users = [
      { userId: "repeat", registeredAt: Date.parse("2026-01-02T10:00:00.000Z") },
      { userId: "boundary", registeredAt: Date.parse("2026-01-02T10:00:00.000Z") },
      { userId: "same-day", registeredAt: Date.parse("2026-01-02T10:00:00.000Z") },
      { userId: "late", registeredAt: Date.parse("2026-01-02T10:00:00.000Z") },
    ];
    const events = [
      { userId: "repeat", at: Date.parse("2026-01-02T12:00:00.000Z") },
      { userId: "repeat", at: Date.parse("2026-01-04T00:00:00.000Z") },
      { userId: "repeat", at: Date.parse("2026-01-09T23:59:59.999Z") },
      { userId: "boundary", at: Date.parse("2026-01-02T12:00:00.000Z") },
      { userId: "boundary", at: Date.parse("2026-01-10T00:00:00.000Z") },
      { userId: "same-day", at: Date.parse("2026-01-02T12:00:00.000Z") },
      { userId: "same-day", at: Date.parse("2026-01-02T23:00:00.000Z") },
      { userId: "late", at: Date.parse("2026-01-03T10:00:00.000Z") },
    ];
    expect(
      buildRepeatEditResult(
        {
          from: Date.parse("2026-01-02T00:00:00.000Z"),
          to: Date.parse("2026-01-03T00:00:00.000Z"),
        },
        users,
        events,
        Date.parse("2026-01-20T00:00:00.000Z"),
      ),
    ).toEqual({
      first24hEditors: 3,
      reEditedOnDays1To7: 1,
      rate: 1 / 3,
      observing: false,
      buckets: [
        {
          date: "2026-01-02",
          first24hEditors: 3,
          reEditedOnDays1To7: 1,
          rate: 1 / 3,
          observing: false,
        },
      ],
    });
  });

  it("marks a cohort as observing while a re-edit window is still open", () => {
    const result = buildRepeatEditResult(
      {
        from: Date.parse("2026-01-02T00:00:00.000Z"),
        to: Date.parse("2026-01-03T00:00:00.000Z"),
      },
      [{ userId: "user", registeredAt: Date.parse("2026-01-02T10:00:00.000Z") }],
      [{ userId: "user", at: Date.parse("2026-01-02T12:00:00.000Z") }],
      Date.parse("2026-01-05T00:00:00.000Z"),
    );
    expect(result.observing).toBe(true);
  });
});

describe("buildEditUsersResult", () => {
  it("deduplicates users across the rolling UTC-day window", () => {
    const result = buildEditUsersResult(
      {
        from: Date.parse("2026-01-09T00:00:00.000Z"),
        to: Date.parse("2026-01-10T00:00:00.000Z"),
      },
      7,
      [
        { userId: "a", at: Date.parse("2026-01-03T00:00:00.000Z") },
        { userId: "a", at: Date.parse("2026-01-09T12:00:00.000Z") },
        { userId: "b", at: Date.parse("2026-01-02T23:59:59.999Z") },
        { userId: "c", at: Date.parse("2026-01-04T00:00:00.000Z") },
      ],
      Date.parse("2026-01-20T00:00:00.000Z"),
    );
    expect(result).toEqual({
      latestUsers: 2,
      latestWindowStart: "2026-01-03",
      latestWindowEnd: "2026-01-09",
      observing: false,
      buckets: [{ date: "2026-01-09", users: 2, observing: false }],
    });
  });

  it("marks a bucket as observing while its last UTC day is unfinished", () => {
    const result = buildEditUsersResult(
      {
        from: Date.parse("2026-01-09T00:00:00.000Z"),
        to: Date.parse("2026-01-10T00:00:00.000Z"),
      },
      7,
      [{ userId: "a", at: Date.parse("2026-01-09T00:00:00.000Z") }],
      Date.parse("2026-01-09T12:00:00.000Z"),
    );
    expect(result.observing).toBe(true);
    expect(result.buckets[0]?.observing).toBe(true);
  });
});

describe("edit activity ranges", () => {
  it("covers every observation window needed by each metric", () => {
    expect(firstEditActivityRange(range)).toEqual({
      from: range.from,
      to: (Math.floor(range.from / DAY_MS) + 2) * DAY_MS,
    });
    expect(repeatEditActivityRange(range)).toEqual({
      from: range.from,
      to: (Math.floor(range.from / DAY_MS) + 9) * DAY_MS,
    });
    expect(editUsersActivityRange(range, 7)).toEqual({
      from: (Math.floor(range.from / DAY_MS) - 6) * DAY_MS,
      to: (Math.floor(range.from / DAY_MS) + 1) * DAY_MS,
    });
  });
});

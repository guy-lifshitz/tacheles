import { readFileSync } from "fs";
import { describe, test, expect } from "bun:test";
import { check } from "../../src/check.js";
import { resolveDetector } from "../../src/tells/registry.js";
import type { Profile, Severity } from "../../src/types.js";

function loadProfile(name: string): Profile {
  const url = new URL(`../../src/profiles/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf-8")) as Profile;
}

function single(tellId: string, severity: Severity = "MEDIUM"): Profile {
  return { name: "test-en-tells", rules: [{ tellId, enabled: true, severity }] };
}

function fires(tellId: string, text: string): number {
  return check(text, single(tellId)).filter((f) => f.ruleId === tellId).length;
}

const NEW_TELLS = [
  "en-semicolon-antithesis",
  "en-semicolon-density",
  "en-loss-aphorism",
  "en-telegraphic-fragment",
  "en-closing-nugget-single",
];

const EN_PROFILES = ["essay-en", "consulting-en-formal", "technical-en"];

// Model-style sentences that every EN profile passed clean before these tells existed.
const BAD = [
  "The restore was never rehearsed. Without logs, the alert is blind.",
  "Your backups still run; they have to be tested.",
  "Keyed on the user ID and on the session token; never on the IP header. Everyone else gets a 429.",
  "The patch window is unchanged; the risk is the exposure time, and an early fix closes it.",
  "Attackers try one door at a time; defenders watch every door at once.",
  "A firewall limits the blast radius; segmentation prevents the spread.",
];

describe("registry wiring", () => {
  test("every new tell resolves to a runnable detector", () => {
    for (const id of NEW_TELLS) expect(resolveDetector(id)).not.toBeNull();
  });
});

describe("model-style sentences", () => {
  test("1: 'Without logs, the alert is blind' → en-loss-aphorism", () => {
    expect(fires("en-loss-aphorism", BAD[0]!)).toBe(1);
  });
  test("2: 'Your backups still run; they have to be tested' → en-semicolon-antithesis", () => {
    expect(fires("en-semicolon-antithesis", BAD[1]!)).toBe(1);
  });
  test("3: 'Keyed on …; never on …' → en-telegraphic-fragment", () => {
    expect(fires("en-telegraphic-fragment", BAD[2]!)).toBe(1);
  });
  test("4: 'The patch window is unchanged; the risk is …' → en-semicolon-antithesis", () => {
    expect(fires("en-semicolon-antithesis", BAD[3]!)).toBe(1);
  });
  test("5: 'Attackers try …; defenders watch …' → en-semicolon-antithesis", () => {
    expect(fires("en-semicolon-antithesis", BAD[4]!)).toBe(1);
  });
  test("6: 'A firewall limits …; segmentation prevents …' → en-semicolon-antithesis", () => {
    expect(fires("en-semicolon-antithesis", BAD[5]!)).toBe(1);
  });

  for (const name of EN_PROFILES) {
    test(`${name}: every sentence is flagged by a new tell`, () => {
      const profile = loadProfile(name);
      for (const s of BAD) {
        const hits = check(s, profile).filter((f) => NEW_TELLS.includes(f.ruleId));
        expect(hits.length).toBeGreaterThan(0);
      }
    });
  }

  test("severity per profile: semicolon antithesis HIGH in essay-en, MEDIUM in consulting/technical", () => {
    const sev = (p: string) =>
      check(BAD[1]!, loadProfile(p)).find((f) => f.ruleId === "en-semicolon-antithesis")?.severity;
    expect(sev("essay-en")).toBe("HIGH");
    expect(sev("consulting-en-formal")).toBe("MEDIUM");
    expect(sev("technical-en")).toBe("MEDIUM");
  });

  test("severity per profile: loss aphorism HIGH, fragment MEDIUM in every EN profile", () => {
    for (const p of EN_PROFILES) {
      const profile = loadProfile(p);
      expect(check(BAD[0]!, profile).find((f) => f.ruleId === "en-loss-aphorism")?.severity).toBe("HIGH");
      expect(check(BAD[2]!, profile).find((f) => f.ruleId === "en-telegraphic-fragment")?.severity).toBe("MEDIUM");
    }
  });

  test("the Russian profile does not run the English tells", () => {
    const ru = loadProfile("essay-ru");
    for (const s of BAD) {
      expect(check(s, ru).filter((f) => NEW_TELLS.includes(f.ruleId)).length).toBe(0);
    }
  });
});

describe("en-semicolon-antithesis negatives", () => {
  test("a semicolon list is not an antithesis", () => {
    expect(fires("en-semicolon-antithesis", "Ports: 80; 443; 8080.")).toBe(0);
    expect(fires("en-semicolon-antithesis", "We tested three sites: Berlin, Germany; Austin, Texas; and Lagos, Nigeria.")).toBe(0);
  });
  test("long clauses on either side do not fire", () => {
    expect(
      fires(
        "en-semicolon-antithesis",
        "The migration moved every tenant database to the new cluster over a weekend with a single rollback window; the team then spent two weeks chasing replication lag on the reporting replicas."
      )
    ).toBe(0);
  });
  test("a semicolon followed by a non-clause does not fire", () => {
    expect(fires("en-semicolon-antithesis", "We shipped the fix on Monday; and then the pager went quiet for a week.")).toBe(0);
  });
  test("headings, list items and code are skipped", () => {
    const text = [
      "# Backups run; restores fail",
      "",
      "- Attackers try one door; defenders watch them all.",
      "",
      "```",
      "a = 1; b = 2;",
      "```",
      "",
      "The backup job copies the database to a second region every night.",
    ].join("\n");
    expect(fires("en-semicolon-antithesis", text)).toBe(0);
  });
});

describe("en-semicolon-density", () => {
  const filler = "The backup job copies the database to a second region and records the run in the audit log. ";
  test("fires when clause-joining semicolons exceed the threshold", () => {
    const semi = "The window is unchanged; the risk is the exposure. ";
    expect(fires("en-semicolon-density", filler.repeat(20) + semi.repeat(4))).toBe(1);
  });
  test("does not fire on prose with no semicolons or below the word floor", () => {
    expect(fires("en-semicolon-density", filler.repeat(30))).toBe(0);
    expect(fires("en-semicolon-density", "One; two. Three; four.")).toBe(0);
  });
  test("list sentences with 3+ semicolons do not count", () => {
    expect(fires("en-semicolon-density", filler.repeat(20) + "Ports: 80; 443; 8080; 8443. ".repeat(4))).toBe(0);
  });
});

describe("en-loss-aphorism", () => {
  test("positive variants", () => {
    expect(fires("en-loss-aphorism", "Without context, every alert is just noise.")).toBe(1);
    expect(fires("en-loss-aphorism", "Without telemetry, your SOC is flying blind and the dashboards are useless.")).toBeGreaterThan(0);
    expect(fires("en-loss-aphorism", "Take away the logs and the investigation is guesswork.")).toBe(1);
    expect(fires("en-loss-aphorism", "Without ownership, there is no accountability.")).toBe(1);
  });
  test("real conditionals with a concrete outcome do not fire", () => {
    expect(fires("en-loss-aphorism", "Without a valid token, the API returns 401.")).toBe(0);
    expect(fires("en-loss-aphorism", "Without global routing, the traffic ran into the account's regional quotas.")).toBe(0);
    expect(fires("en-loss-aphorism", "Without a ceiling, good research gets shipped too early.")).toBe(0);
  });
});

describe("en-telegraphic-fragment", () => {
  test("participle-led and Never-led fragments fire", () => {
    expect(fires("en-telegraphic-fragment", "Scoped to the payments network and the two jump hosts.")).toBe(1);
    expect(fires("en-telegraphic-fragment", "Never on the client-supplied header.")).toBe(1);
  });
  test("a participle phrase followed by a main clause does not fire", () => {
    expect(fires("en-telegraphic-fragment", "Built in 2019, the tool scans every repository nightly.")).toBe(0);
    expect(fires("en-telegraphic-fragment", "Based on the logs, we blocked the range.")).toBe(0);
    expect(fires("en-telegraphic-fragment", "Founded in 2025 by former researchers, the startup launched with $80M.")).toBe(0);
  });
  test("imperatives and list items are not fragments", () => {
    expect(fires("en-telegraphic-fragment", "Never trust the X-Forwarded-For header.")).toBe(0);
    expect(fires("en-telegraphic-fragment", "- Keyed on the user ID; never on the IP header.")).toBe(0);
    expect(fires("en-telegraphic-fragment", "| Keyed on the user ID | never on the IP header. |")).toBe(0);
  });
});

describe("en-closing-nugget-single", () => {
  const LONG =
    "The backup job runs every night and copies the primary database to a second region, then writes a checksum for each table to the audit log, which lets the on-call engineer confirm the copy without opening the restore console.";
  test("a short generic closer after a long paragraph fires (LOW)", () => {
    const f = check(`${LONG} The checksum does the work.`, single("en-closing-nugget-single", "LOW")).filter(
      (x) => x.ruleId === "en-closing-nugget-single"
    );
    expect(f.length).toBe(1);
    expect(f[0]!.severity).toBe("LOW");
  });
  test("a short factual ending with a number does not fire", () => {
    expect(fires("en-closing-nugget-single", `${LONG} The copy takes 15 minutes.`)).toBe(0);
  });
  test("a short paragraph or a long closing sentence does not fire", () => {
    expect(fires("en-closing-nugget-single", "We moved the backups. The checksum does the work.")).toBe(0);
    expect(
      fires("en-closing-nugget-single", `${LONG} After that the team rewrote the restore runbook so it covers the reporting replicas too.`)
    ).toBe(0);
  });
});

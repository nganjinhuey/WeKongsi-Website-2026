import test from "node:test";
import assert from "node:assert/strict";
import {
  monthlyShare, coShare, bandForAge, sharingCapFor, minimumBalanceFor, coShareCapFor,
  AGE_BANDS, SHARING_BASE, SHARING_RATIOS, COB_MONTHLY, CO_SHARE_RATES, CO_SHARE_CAPS,
} from "./weshare-math.ts";

test("monthly share divides the month's bills across active members", () => {
  const r = monthlyShare(100_000, 8_000);
  assert.equal(r.rawShare, 12.5);
  assert.equal(r.perMember, 12.5);
  assert.equal(r.capped, false);
  assert.equal(r.carriedPerMember, 0);
});

test("monthly share is held at the RM60 base cap", () => {
  const r = monthlyShare(800_000, 8_000);
  assert.equal(r.rawShare, 100);
  assert.equal(r.perMember, SHARING_BASE);
  assert.equal(r.capped, true);
});

test("the amount the cap holds back is carried forward, per member and in total", () => {
  const r = monthlyShare(800_000, 8_000);
  assert.equal(r.carriedPerMember, 40);
  assert.equal(r.carriedTotal, 320_000);
  // What members share plus what is carried equals the month's bills.
  assert.equal(r.perMember * 8_000 + r.carriedTotal, 800_000);
});

test("a month with no approved bills costs nothing", () => {
  const r = monthlyShare(0, 8_000);
  assert.equal(r.perMember, 0);
  assert.equal(r.capped, false);
  assert.equal(r.carriedTotal, 0);
});

test("the published October 2026 month reproduces its own figures", () => {
  const r = monthlyShare(380_527.94, 6_274);
  assert.ok(Math.abs(r.rawShare - 60.65) < 0.01, `rawShare was ${r.rawShare}`);
  assert.equal(r.perMember, 60);
  assert.equal(r.capped, true);
});

test("zero or missing members divides by nothing rather than by zero", () => {
  for (const n of [0, -1, Number.NaN]) {
    const r = monthlyShare(100_000, n);
    assert.equal(r.perMember, 0);
    assert.ok(Number.isFinite(r.rawShare));
  }
});

/* ---- The sharing ratio ---- */

test("the middle band's ratio is 1, so its cap is the base figure", () => {
  assert.equal(SHARING_RATIOS["5-45"], 1);
  assert.equal(sharingCapFor("5-45"), SHARING_BASE);
  assert.equal(sharingCapFor("5-45"), 60);
});

test("the outer bands are capped at their multiple of the base", () => {
  assert.equal(sharingCapFor("0-4"), 120);
  assert.equal(sharingCapFor("46+"), 90);
});

test("the same heavy month is capped differently by band", () => {
  for (const band of AGE_BANDS) {
    const r = monthlyShare(800_000, 8_000, sharingCapFor(band));
    assert.equal(r.rawShare, 100, "the division itself does not depend on the band");
    assert.equal(r.perMember, Math.min(100, sharingCapFor(band)));
  }
  // The youngest band's ceiling is above this month's raw share, so it is not capped.
  assert.equal(monthlyShare(800_000, 8_000, sharingCapFor("0-4")).capped, false);
});

test("the minimum balance is the band's sharing ceiling plus the COB fee", () => {
  assert.equal(COB_MONTHLY, 15);
  assert.equal(minimumBalanceFor("0-4"), 135);
  assert.equal(minimumBalanceFor("5-45"), 75);
  assert.equal(minimumBalanceFor("46+"), 105);
  for (const band of AGE_BANDS) {
    assert.equal(minimumBalanceFor(band), sharingCapFor(band) + COB_MONTHLY);
  }
});

/* ---- Co-share ---- */

test("co-share rate follows the age band", () => {
  assert.equal(coShare(1_000, "0-4").memberPays, 250);
  assert.equal(coShare(1_000, "5-45").memberPays, 100);
  assert.equal(coShare(1_000, "46+").memberPays, 200);
  assert.deepEqual(CO_SHARE_RATES, { "0-4": 0.25, "5-45": 0.1, "46+": 0.2 });
});

test("co-share is capped at RM500 per admission for all but the youngest band", () => {
  const r = coShare(50_000, "5-45");
  assert.equal(r.rawCoShare, 5_000);
  assert.equal(r.memberPays, 500);
  assert.equal(r.capped, true);
  assert.equal(r.communityShares, 49_500);
  assert.equal(CO_SHARE_CAPS["46+"], 500);
});

test("the youngest band is capped at RM1,000, and RM2,000 on a repeat admission", () => {
  assert.equal(coShare(50_000, "0-4").memberPays, 1_000);
  assert.equal(coShare(50_000, "0-4", false, true).memberPays, 2_000);
  // The higher repeat ceiling only exists for the youngest band.
  assert.equal(coShareCapFor("5-45", true), 500);
  assert.equal(coShareCapFor("46+", true), 500);
});

test("a repeat admission below the ceiling still pays only the rate", () => {
  // 25% of RM2,000 is RM500 — under both of the youngest band's ceilings.
  const r = coShare(2_000, "0-4", false, true);
  assert.equal(r.memberPays, 500);
  assert.equal(r.capped, false);
});

test("member and community together always account for the whole bill", () => {
  for (const bill of [0, 800, 2_000, 50_000, 1_000_000]) {
    for (const band of AGE_BANDS) {
      for (const repeat of [false, true]) {
        const r = coShare(bill, band, false, repeat);
        assert.equal(r.memberPays + r.communityShares, bill);
      }
    }
  }
});

test("a government hospital admission carries no co-share", () => {
  const r = coShare(50_000, "46+", true);
  assert.equal(r.memberPays, 0);
  assert.equal(r.communityShares, 50_000);
  assert.equal(r.waived, true);
  assert.equal(r.capped, false);
});

test("bandForAge maps ages onto the three bands, including the boundaries", () => {
  assert.equal(bandForAge(0), "0-4");
  assert.equal(bandForAge(4), "0-4");
  assert.equal(bandForAge(5), "5-45");
  assert.equal(bandForAge(45), "5-45");
  assert.equal(bandForAge(46), "46+");
  assert.equal(bandForAge(90), "46+");
});

test("the band boundaries line up with the entry age, so a joiner is in the middle band", () => {
  // Entry runs 5 to 45; every age in that range must map to the one unchanged band.
  for (let age = 5; age <= 45; age++) assert.equal(bandForAge(age), "5-45");
});

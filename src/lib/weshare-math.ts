/**
 * The arithmetic behind the WeShare page's two calculators.
 *
 * Kept as pure functions, separate from the components, for two reasons: the rules are
 * claims about members' money and deserve tests, and the same numbers appear in more
 * than one place on the page. See `weshare-math.test.ts`.
 *
 * Every rule here comes from the Program Guidelines as reflected in `programFacts`:
 * the monthly share is the month's approved bills divided across active members and
 * capped at a figure that depends on the member's age band; co-share is an age-banded
 * percentage of the approved bill, capped per admission, and waived entirely at
 * government hospitals.
 */

/**
 * The three age bands, counted on the member's current age.
 *
 * The boundaries line up with the entry age: a member joins between 5 and 45, so the
 * middle band is the one almost every member is in on the day they enrol, and the
 * outer two are the ones a membership moves into — downward never, upward once.
 */
export type AgeBand = "0-4" | "5-45" | "46+";

export const AGE_BANDS: readonly AgeBand[] = ["0-4", "5-45", "46+"] as const;

/**
 * The base monthly inpatient sharing cap, in ringgit, before the age band's ratio.
 *
 * This is the figure the programme is built around and the one the middle band pays:
 * its ratio is 1, so a member aged 5 to 45 is capped at exactly this.
 */
export const SHARING_BASE = 60;

/**
 * The sharing ratio — the multiple applied to a member's sharing for their age band.
 *
 * Hospital admissions are more frequent at both ends of the range, so the two outer
 * bands carry a larger share of the same pool. The middle band is 1 by definition, not
 * by coincidence: the ratio is expressed as a multiple *of* what that band shares.
 */
export const SHARING_RATIOS: Record<AgeBand, number> = {
  "0-4": 2,
  "5-45": 1,
  "46+": 1.5,
};

/** The optional Conditional Outpatient Benefit, per month, in ringgit. */
export const COB_MONTHLY = 15;

/** The most a member in this band shares in a month. */
export const sharingCapFor = (band: AgeBand) => SHARING_BASE * SHARING_RATIOS[band];

/**
 * The minimum a member in this band keeps in their Sharing Account, and the amount
 * monthly auto-billing deducts.
 *
 * It is the month's sharing ceiling plus the COB fee — enough to meet the heaviest
 * month the cap allows without the account running dry mid-period.
 */
export const minimumBalanceFor = (band: AgeBand) => sharingCapFor(band) + COB_MONTHLY;

/** Co-share rate by age band, as a fraction of the approved bill. */
export const CO_SHARE_RATES: Record<AgeBand, number> = {
  "0-4": 0.25,
  "5-45": 0.1,
  "46+": 0.2,
};

/**
 * The most a member pays towards one approved admission, by band.
 *
 * The youngest band's ceiling is higher than everyone else's because its co-share rate
 * is applied to admissions that are both more frequent and, per admission, more often
 * repeated — see `CO_SHARE_CAP_REPEAT`.
 */
export const CO_SHARE_CAPS: Record<AgeBand, number> = {
  "0-4": 1_000,
  "5-45": 500,
  "46+": 500,
};

/**
 * The ceiling for a second admission inside `REPEAT_ADMISSION_DAYS` of the previous
 * one. Only the youngest band has a separate figure; for the others a repeat admission
 * is capped like any other.
 */
export const CO_SHARE_CAP_REPEAT: Record<AgeBand, number> = {
  "0-4": 2_000,
  "5-45": 500,
  "46+": 500,
};

/** How long after an admission a further admission counts as a repeat. */
export const REPEAT_ADMISSION_DAYS = 365;

/** The co-share ceiling that applies to one admission. */
export const coShareCapFor = (band: AgeBand, repeatAdmission = false) =>
  repeatAdmission ? CO_SHARE_CAP_REPEAT[band] : CO_SHARE_CAPS[band];

export type ShareResult = {
  /** Bills divided across active members, before the cap is applied. */
  rawShare: number;
  /** What the member actually shares this month. */
  perMember: number;
  /** True when the division came out above the cap. */
  capped: boolean;
  /** Per member, the part of the raw share the cap held back. */
  carriedPerMember: number;
  /** Across every active member — the month's total carried forward. */
  carriedTotal: number;
};

/**
 * What one member shares in a month.
 *
 * A month with no approved bills costs nothing: there is no floor, only a ceiling.
 * Anything the cap holds back is carried forward rather than written off, which is why
 * `carried*` is returned rather than discarded.
 *
 * The cap defaults to the middle band's, which is the base figure — pass
 * `sharingCapFor(band)` to compute it for one of the outer bands.
 */
export function monthlyShare(
  approvedBills: number,
  activeMembers: number,
  cap: number = SHARING_BASE,
): ShareResult {
  // No members means nothing to divide by — not an error, just nothing shared.
  if (!Number.isFinite(activeMembers) || activeMembers <= 0 || approvedBills <= 0) {
    return { rawShare: 0, perMember: 0, capped: false, carriedPerMember: 0, carriedTotal: 0 };
  }
  const rawShare = approvedBills / activeMembers;
  const perMember = Math.min(rawShare, cap);
  const carriedPerMember = Math.max(0, rawShare - cap);
  return {
    rawShare,
    perMember,
    capped: rawShare > cap,
    carriedPerMember,
    carriedTotal: carriedPerMember * activeMembers,
  };
}

export type CoShareResult = {
  /** The age-banded percentage applied, as a fraction. */
  rate: number;
  /** The ceiling that applied to this admission. */
  cap: number;
  /** The member's portion before the per-admission cap. */
  rawCoShare: number;
  /** What the member actually pays. */
  memberPays: number;
  /** What the community shares — the rest of the approved bill. */
  communityShares: number;
  /** True when the per-admission cap reduced what the member pays. */
  capped: boolean;
  /** True when this was waived because it is a government hospital. */
  waived: boolean;
};

/**
 * The member's own portion of an approved inpatient bill.
 *
 * A government hospital admission carries no co-share at all, so the switch short-
 * circuits the whole calculation rather than multiplying by zero — the distinction
 * matters for the line of explanation the widget shows.
 */
export function coShare(
  approvedBill: number,
  band: AgeBand,
  governmentHospital = false,
  repeatAdmission = false,
): CoShareResult {
  const rate = CO_SHARE_RATES[band];
  const cap = coShareCapFor(band, repeatAdmission);
  const bill = Math.max(0, approvedBill);

  if (governmentHospital) {
    return {
      rate,
      cap,
      rawCoShare: 0,
      memberPays: 0,
      communityShares: bill,
      capped: false,
      waived: true,
    };
  }

  const rawCoShare = bill * rate;
  const memberPays = Math.min(rawCoShare, cap);
  return {
    rate,
    cap,
    rawCoShare,
    memberPays,
    communityShares: bill - memberPays,
    capped: rawCoShare > cap,
    waived: false,
  };
}

/** The age band a given age falls into. */
export function bandForAge(age: number): AgeBand {
  if (age <= 4) return "0-4";
  if (age <= 45) return "5-45";
  return "46+";
}

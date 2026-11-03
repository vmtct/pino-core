/** PAP-1373: D1 consumer contract. Embed inside the business write statement,
 * never replace this with an application-side read/check/write. A missing week
 * or unavailable column fails closed. CENTER weeks remain false by default.
 */
export const GLOBAL_WEEK_REGISTRATION_OPEN_SQL =
  "EXISTS(SELECT 1 FROM term_weeks WHERE id=? AND global_week_registration_locked=0)";
export const GLOBAL_WEEK_REGISTRATION_CONTROL_OPEN_SQL =
  "EXISTS(SELECT 1 FROM term_weeks WHERE id=wc.term_week_id AND global_week_registration_locked=0)";

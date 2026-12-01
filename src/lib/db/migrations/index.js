import m001 from "./001-initial.js";
import m002 from "./002-add-duration.js";
import m003 from "./003-api-key-policy.js";
import m004 from "./004-api-key-rate-limits.js";
import m007 from "./007-api-key-token-quota.js";
import m008 from "./008-add-automate-tables.js";
import m009 from "./009-api-key-token-reset.js";
import m010 from "./010-topup-invoices.js";
import m011 from "./011-buy-key-invoices.js";
import m012 from "./012-short-invoice-ttl.js";
import m013 from "./013-api-key-change-key-toggle.js";
import m014 from "./014-api-key-manage-ip-toggle.js";
import m015 from "./015-informations.js";
import m016 from "./016-promos.js";
import m017 from "./017-promo-claim-snapshots.js";
import m018 from "./018-plans.js";
import m019 from "./019-promo-max-claims.js";
import m020 from "./020-plan-validity-days.js";
import m021 from "./021-referrals.js";
import m022 from "./022-plan-referral-flag.js";
import m023 from "./023-key-payg-plan.js";
import m024 from "./024-plans-payg-type.js";

export const MIGRATIONS = [m001, m002, m003, m004, m007, m008, m009, m010, m011, m012, m013, m014, m015, m016, m017, m018, m019, m020, m021, m022, m023, m024].sort((a, b) => a.version - b.version);

export function latestVersion() {
  return MIGRATIONS.length ? MIGRATIONS[MIGRATIONS.length - 1].version : 0;
}

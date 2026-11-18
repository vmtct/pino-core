// PAP-2102: synthetic fixture sections extracted from the single canonical migration.
import {readFileSync} from 'node:fs';
const migration=readFileSync(new URL('../migrations/0189_pinoria_pls_wish_atomic_economy.sql',import.meta.url),'utf8');
const markers={
  "pap2029-self-ownership-candidate.sql": "-- PAP-2029 / PNR-WISH. Non-deployable candidate; final settlement guards required.",
  "pap2029-pls-balance-candidate.sql": "-- PAP-2029 / PNR-WISH. Candidate migration component; do not deploy alone.",
  "pap2029-wish-version-pity-candidate.sql": "-- PAP-2029 / PNR-WISH. Static candidate, NOT independently deployable.",
  "pap2029-wish-config-candidate.sql": "-- PAP-2029 / PNR-WISH. Draft ledger candidate; depends on version/pity schema.",
  "pap2029-wish-settlement-candidate.sql": "-- PAP-2029 / PNR-WISH. Candidate final receipt guard, synthetic test only.",
  "pap2029-wish-reversal-candidate.sql": "-- PAP-2029 / PNR-WISH. Candidate strict reversal storage, not deployable alone."
};
export function wishMigrationSection(name){
 const keys=Object.keys(markers),i=keys.indexOf(name);
 if(i<0)throw new Error('Unknown Wish migration section');
 const start=migration.indexOf(markers[name]);
 const end=i+1<keys.length?migration.indexOf(markers[keys[i+1]]):migration.length;
 if(start<0||end<=start||migration.indexOf(markers[name],start+1)>=0)throw new Error('Invalid Wish migration section markers');
 return migration.slice(start,end).trim();
}

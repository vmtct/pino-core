import {readFileSync} from "node:fs";
/** PAP-2512 Numbered migration regression helper. */
export const historical=[
 "access_staff_foundation_role_insert","access_staff_foundation_role_update","access_staff_foundation_role_delete",
 "access_staff_foundation_permission_insert","access_staff_foundation_permission_update","access_staff_foundation_permission_delete",
 "access_staff_foundation_assignment_insert"
];
export const successor=readFileSync(new URL("../migrations/0220_staff_custom_role_identity.sql",import.meta.url),"utf8");

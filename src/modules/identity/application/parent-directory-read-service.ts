import {parentContactDisplay,type ParentContactDisplay} from "./parent-contact-display";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export interface ParentDirectoryItem {
  id: CanonicalId<"parent_user">;
  displayName: string | null;
  /** Core owned CAS version, never a browser-inferred timestamp. */
  version: number;
  maskedContact: string | null;
  contactDisplay?:ParentContactDisplay;
  linkedStudentCount: number;
  centers: string[];
  /** Canonical database timestamps; formatted in Vietnam time only by the BO renderer. */
  createdAt: string;
  createdBy: null;
  updatedAt: string;
  updatedBy: null;
  attention: null;
}
export interface ParentDirectoryPage {
  items: ParentDirectoryItem[];
  total: number;
  limit: number;
  offset: number;
}

interface ParentListRow {
  id: string;
  display_name: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  linked_student_count: number;
  primary_contact: string | null;
  contact_type: string | null;
}
interface CenterRow { parent_user_id: string; center_name: string; }

/**
 * PAP-1029 temporary read projection over the existing effective-dated Guardian ledger.
 * Uses only current ACTIVE relationships; intentionally does not mutate the legacy schema.
 * The greenfield current-link migration remains a separate release admission.
 */
export class ParentDirectoryReadService {
  constructor(private readonly db: D1Database) {}

  async directory(input: {
    limit?: number;
    offset?: number;
    centerIds?: readonly CanonicalId<"center">[] | null;
    now?: string;
    contactDisplayCenterId?:CanonicalId<"center">;
  } = {}): Promise<ParentDirectoryPage> {
    const limit = input.limit ?? 100, offset = input.offset ?? 0;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
        !Number.isSafeInteger(offset) || offset < 0 || offset > 10000) {
      throw new Error("Invalid bounded Parent Directory page");
    }
    const centerIds = input.centerIds ?? null;
    // PAP-2781: D1 caps parameters at 100. Keep the single-Center plan,
    // but bind larger authorized Center sets as one JSON list; the SQL
    // predicate is constant and the existing null/empty scope semantics stay intact.
    const centerSetSql = centerIds?.length === 1 ? "?" : "SELECT value FROM json_each(?)";
    const centerSetBindings = centerIds?.length ? [centerIds.length === 1 ? centerIds[0]! : JSON.stringify(centerIds)] : [];
    const displayCenter=centerIds?.length===1&&input.contactDisplayCenterId===centerIds[0]?input.contactDisplayCenterId:undefined;
    // PAP-1752 / Epic PAP-1384 SCH-PARENTS-GUARDIANS:
    // A globally entitled Founder may query any real Center, but an unknown
    // single selected Center must not receive a falsely attested scope receipt.
    // Authorization is checked by the BO transport before this data read.
    if (centerIds?.length === 1) {
      const activeCenter = await this.db.prepare(
        "SELECT id FROM centers WHERE id=? AND status='active' LIMIT 1"
      ).bind(centerIds[0]).first<{ id: string }>();
      if (!activeCenter) throw new DomainError({
        code: ErrorCode.NotFound,
        message: "Selected active Center was not found",
        category: "not_found",
        httpStatus: 404,
      });
    }
    const now = input.now ?? new Date().toISOString();
    const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
    // Mirror the canonical Learner visibility rule: administrative Center affiliation
    // OR an eligible active placement. An unplaced student with a real Center must
    // not make their Parent disappear from center-scoped BO.
    const centerJoin = centerIds === null ? "" :
      centerIds.length === 0 ? " AND 1=0" :
      " AND (EXISTS (SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=gr.student_id AND a.center_id IN (" + centerSetSql + "))" +
      " OR EXISTS (SELECT 1 FROM subscriptions sb JOIN enrollments en ON en.subscription_id=sb.id JOIN running_classes rc ON rc.id=en.running_class_id WHERE sb.student_profile_id=gr.student_id AND sb.lifecycle='ACTIVE' AND en.effective_from_local_date<=? AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) AND rc.center_id IN (" + centerSetSql + ")))";
    const currentRelationship = "gr.status='ACTIVE' AND gr.effective_from<=? AND (gr.effective_until_exclusive IS NULL OR ?<gr.effective_until_exclusive)";
    // PAP-1725: an authorized Center sees a Parent through either a current
    // eligible Guardian link OR its explicit administrative affiliation. The
    // latter does not create a fake student/Guardian relation.
    const parentScope = centerIds === null ? "" : centerIds.length === 0 ? " AND 1=0" :
      " AND (EXISTS (SELECT 1 FROM guardian_relationships gr JOIN student_profile_identity_view active_student ON active_student.id=gr.student_id AND active_student.status='ACTIVE' WHERE gr.parent_user_id=p.id AND " + currentRelationship + centerJoin + ")" +
      " OR EXISTS (SELECT 1 FROM parent_center_affiliations pa JOIN centers ac ON ac.id=pa.center_id AND ac.status='active' WHERE pa.parent_user_id=p.id AND pa.status='ACTIVE' AND pa.center_id IN (" + centerSetSql + ")))";
    const centerBindings = centerSetBindings.length ? [...centerSetBindings, localDate, localDate, ...centerSetBindings] : [];
    const scopeBindings = centerSetBindings.length ? [now, now, ...centerBindings, ...centerSetBindings] : [];
    const totalRow = await this.db.prepare(
      "SELECT COUNT(*) total FROM parent_user_identity_view p WHERE p.status='ACTIVE'" + parentScope
    ).bind(...scopeBindings).first<{ total: number }>();
    const currentCount = "(SELECT COUNT(DISTINCT gr.student_id) FROM guardian_relationships gr JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE' WHERE gr.parent_user_id=p.id AND " + currentRelationship + centerJoin + ")";
    const contact = "(SELECT i.normalized_value FROM parent_contact_identifiers i WHERE i.parent_user_id=p.id AND i.retired_at IS NULL ORDER BY i.is_primary DESC,i.id LIMIT 1)";
    const contactType = "(SELECT i.identifier_type FROM parent_contact_identifiers i WHERE i.parent_user_id=p.id AND i.retired_at IS NULL ORDER BY i.is_primary DESC,i.id LIMIT 1)";
    const currentCenter=displayCenter?" AND EXISTS(SELECT 1 FROM centers active_center WHERE active_center.id=? AND active_center.status='active')":"";
    const pageRows = (await this.db.prepare(
      "SELECT p.id,p.display_name,p.version,p.created_at,p.updated_at," + currentCount + " linked_student_count," +
      contact + " primary_contact," + contactType + " contact_type FROM parent_user_identity_view p " +
      "WHERE p.status='ACTIVE'" + parentScope + currentCenter + " ORDER BY lower(coalesce(p.display_name,'')),p.id LIMIT ? OFFSET ?"
    ).bind(now, now, ...centerBindings, ...scopeBindings,...(displayCenter?[displayCenter]:[]), limit, offset).all<ParentListRow>()).results;
    const ids = pageRows.map(row => row.id);
    const centers = new Map<string, string[]>();
    if (ids.length) {
      // The page remains bounded to 100 rows, not 100 SQL variables.
      // Both enrichment reads use the exact selected page IDs as one bind.
      const pageIdsJson = JSON.stringify(ids);
      const allowed = centerIds === null ? "" : centerIds.length === 0 ? " AND 1=0" :
        " AND c.id IN (" + centerSetSql + ")";
      const rows = (await this.db.prepare(
        "SELECT DISTINCT gr.parent_user_id,c.display_name center_name FROM guardian_relationships gr " +
        "JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE' " +
        "JOIN centers c ON c.status='active' " +
        "WHERE gr.parent_user_id IN (SELECT value FROM json_each(?)) AND " + currentRelationship +
        " AND (EXISTS (SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=gr.student_id AND a.center_id=c.id)" +
        " OR EXISTS (SELECT 1 FROM subscriptions s JOIN enrollments e ON e.subscription_id=s.id JOIN running_classes rc ON rc.id=e.running_class_id " +
        "WHERE s.student_profile_id=gr.student_id AND s.lifecycle='ACTIVE' AND e.effective_from_local_date<=? " +
        "AND (e.effective_until_exclusive_local_date IS NULL OR e.effective_until_exclusive_local_date>?) AND rc.center_id=c.id))" +
        allowed + " ORDER BY gr.parent_user_id,c.display_name"
      ).bind(pageIdsJson, now, now, localDate, localDate, ...centerSetBindings).all<CenterRow>()).results;
      const addCenter=(parentId:string,name:string)=> {
        const values=centers.get(parentId)??[];
        if(!values.includes(name))centers.set(parentId,[...values,name]);
      };
      for (const row of rows) addCenter(row.parent_user_id,row.center_name);
      // Merge direct administrative affiliations without exposing other
      // Centers to a scoped Manager and without duplicating Parent rows.
      const directScope=centerIds===null?"":centerIds.length===0?" AND 1=0":
        " AND c.id IN ("+centerSetSql+")";
      const directRows=(await this.db.prepare(
        "SELECT pa.parent_user_id,c.display_name center_name FROM parent_center_affiliations pa " +
        "JOIN centers c ON c.id=pa.center_id AND c.status='active' " +
        "WHERE pa.status='ACTIVE' AND pa.parent_user_id IN (SELECT value FROM json_each(?))" +
        directScope+" ORDER BY pa.parent_user_id,c.display_name"
      ).bind(pageIdsJson,...centerSetBindings).all<CenterRow>()).results;
      for(const row of directRows)addCenter(row.parent_user_id,row.center_name);
    }
    return {
      total: Number(totalRow?.total ?? 0), limit, offset,
      items: pageRows.map(row => {
        const contactDisplay=displayCenter?parentContactDisplay(row.primary_contact,row.contact_type):undefined;
        return {
        id: parseCanonicalId<"parent_user">(row.id),
        displayName: row.display_name,
        version: row.version,
        maskedContact: maskParentContact(row.primary_contact, row.contact_type),
        ...(contactDisplay?{contactDisplay}:{}),
        linkedStudentCount: Number(row.linked_student_count),
        centers: centers.get(row.id) ?? [],
        createdAt: row.created_at,
        // PAP-1740: No CCCD-verified actor name is available in Parent Directory.
        // Do not infer an actor name from audit IDs, email, or staff display labels.
        createdBy: null,
        updatedAt: row.updated_at,
        updatedBy: null,
        attention: null,
      };}),
    };
  }
}
/** Legacy masked projection; the explicitly scoped typed contact display is separate. */
export function maskParentContact(value: string | null, kind: string | null): string | null {
  if (!value) return null;
  if (kind === "EMAIL") {
    const at = value.lastIndexOf("@");
    return at <= 0 ? "••••" : value.slice(0, 1) + "•••@" + value.slice(at + 1);
  }
  return value.length <= 4 ? "••••" : value.slice(0, 2) + "••••" + value.slice(-2);
}

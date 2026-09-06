import { parseCanonicalId } from "../../../../platform/ids/canonical-id";
import type {
  CenterNetworkAnchor,
  CenterNetworkAnchorRepository,
} from "../../domain/center-network-presence";

interface AnchorRow {
  center_id: string;
  observed_public_ip: string;
  observed_at: string;
  status: "ACTIVE" | "REVOKED";
  updated_at: string;
}

export class D1CenterNetworkAnchorRepository implements CenterNetworkAnchorRepository {
  constructor(private readonly db: D1Database) {}

  async get(centerId: CenterNetworkAnchor["centerId"]): Promise<CenterNetworkAnchor | null> {
    const row = await this.db.prepare(
      `SELECT center_id,observed_public_ip,observed_at,status,updated_at
       FROM workforce_center_network_anchors WHERE center_id=?`,
    ).bind(centerId).first<AnchorRow>();
    return row ? mapAnchor(row) : null;
  }
  async upsert(anchor: CenterNetworkAnchor): Promise<void> {
    await this.db.prepare(
      `INSERT INTO workforce_center_network_anchors(
         center_id,observed_public_ip,observed_at,status,updated_at
       ) VALUES(?,?,?,?,?)
       ON CONFLICT(center_id) DO UPDATE SET
         observed_public_ip=excluded.observed_public_ip,
         observed_at=excluded.observed_at,
         status=excluded.status,
         updated_at=excluded.updated_at
       WHERE excluded.observed_at > workforce_center_network_anchors.observed_at`,
    ).bind(
      anchor.centerId,
      anchor.observedPublicIp,
      anchor.observedAt,
      anchor.status,
      anchor.observedAt,
    ).run();
  }
}

function mapAnchor(row: AnchorRow): CenterNetworkAnchor {
  return {
    centerId: parseCanonicalId<"center">(row.center_id),
    observedPublicIp: row.observed_public_ip,
    observedAt: row.observed_at,
    status: row.status,
  };
}

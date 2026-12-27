import { sql } from "drizzle-orm";
import type { Database, Transaction } from "@/db/connect";
import { MAX_RELAY_GENERATIONS } from "@/modules/story/video-guardrails";

/** Count consecutive video-derived frame generations along the reference ancestry.
 * Deduplication and a bounded walk also protect against malformed legacy provenance.
 */
export async function relayDepth(db: Database | Transaction, universeId: string, assetId: string) {
  const result = await db.execute<{ depth: number }>(sql`
    with recursive ancestry(id, depth, hops) as (
      select ${assetId}::uuid, 0, 0
      union
      select d.source_asset_id,
        a.depth + case when d.relation = 'video_to_tail_frame' then 1 else 0 end,
        a.hops + 1
      from ancestry a join asset_dependencies d on d.target_asset_id = a.id
      where d.universe_id = ${universeId} and a.hops < 16
        and a.depth < ${MAX_RELAY_GENERATIONS}
        and d.relation in ('reference_to_output', 'video_to_tail_frame', 'video_to_lipsync')
    )
    select coalesce(max(depth), 0)::int as depth from ancestry
  `);
  return Number(result.rows[0]?.depth ?? 0);
}

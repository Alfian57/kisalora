import type messages from "@/messages/en.json";
import styles from "@/app/workspace.module.css";
import { detailFields } from "@/modules/world/contracts";
import type { listWorldRecords } from "@/modules/world/service";
import { CreativeAction, CreativeForm } from "../creative-controls";

type Record = Awaited<ReturnType<typeof listWorldRecords>>[number];
type Copy = typeof messages.world;
type Version = Record["versions"][number];
const kinds = ["style", "prop", "lore"] as const;

export function WorldRecords({ entries, copy, creative, images, universeId, readOnly }: {
  entries: Record[]; copy: Copy; creative: typeof messages.creative;
  images: { value: string; label: string }[]; universeId: string; readOnly: boolean;
}) {
  function fields(kind: Record["kind"], version?: Version) {
    const metadata = kind === "style" ? detailFields.filter((field) => field !== "chronology")
      : kind === "lore" ? (["chronology", "constraints"] as const) : (["constraints"] as const);
    return [
      { kind: "text" as const, name: "title", label: creative.name, max: 120, initial: version?.title },
      { kind: "textarea" as const, name: "description", label: creative.description, max: 2000, optional: true, initial: version?.description },
      { kind: "reference" as const, name: "referenceId", label: creative.image, options: images, optional: true, initial: version?.referenceId ?? undefined },
      ...metadata.map((field) => ({
        kind: "text" as const, name: field, label: copy[field], max: 300, optional: true, initial: version?.details[field],
      })),
    ];
  }
  return <div className={styles.stack}>
    {kinds.map((kind) => <section className={styles.panel} key={kind}>
      <h2 className={styles.cardTitle}>{copy[kind]}</h2>
      {entries.filter((record) => record.kind === kind).map((record) => {
        const path = `/api/v1/world-records/${record.id}`;
        const selected = record.versions.find((version) => version.version === record.activeVersion) ?? record.versions[0];
        return <article className={styles.section} key={record.id}>
          <h3>{selected.title} {record.archivedAt ? `· ${copy.archived}` : ""}</h3>
          <p>{selected.description}</p>
          <dl>{detailFields.filter((field) => selected.details[field]).map((field) => <div key={field}>
            <dt>{copy[field]}</dt><dd>{selected.details[field]}</dd>
          </div>)}</dl>
          {selected.referenceId && <a href={`/api/v1/assets/${selected.referenceId}/content`}>{creative.image}</a>}
          <details>
            <summary>{copy.history}</summary>
            <ul>{record.versions.map((version) => <li key={version.id}>
              {version.version} · {version.title} · {record.activeVersion === version.version ? copy.active : version.approvedAt ? creative.approved : creative.draft}
              {!readOnly && !record.archivedAt && record.activeVersion !== version.version && <CreativeAction copy={creative}
                path={path} label={copy.activate} payload={{ action: "approve", versionId: version.id }} />}
            </li>)}</ul>
          </details>
          {!readOnly && <CreativeAction copy={creative} path={path}
            label={record.archivedAt ? copy.restore : copy.archive} payload={{ action: record.archivedAt ? "restore" : "archive" }} />}
          {!readOnly && !record.archivedAt && <details>
            <summary>{creative.createVersion}</summary>
            <CreativeForm copy={creative} path={path} label={creative.createVersion} fields={fields(kind, selected)} extra={{ action: "version" }} />
          </details>}
        </article>;
      })}
      {!readOnly && <details>
        <summary>{copy.create}</summary>
        <CreativeForm copy={creative} path={`/api/v1/universes/${universeId}/world-records`}
          label={copy.create} fields={fields(kind)} extra={{ kind }} />
      </details>}
    </section>)}
  </div>;
}

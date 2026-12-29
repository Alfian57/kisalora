import type { CSSProperties } from "react";
import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import css from "./studio-skeletons.module.css";

export type HubSkeletonVariant =
  | "cards"
  | "list"
  | "table"
  | "split"
  | "form"
  | "billing"
  | "dashboard"
  | "profile";

export function AppShellSkeleton({
  label,
  variant = "studio",
}: {
  label: string;
  variant?: "studio" | "project" | "admin" | "minimal" | "creator";
}) {
  if (variant === "minimal") {
    return (
      <ContentSkeleton className={css.shellMinimal} label={label}>
        <div className={`${css.centeredCard} ${css.centeredCardWide}`}>
          <SkeletonBlock className={css.titleLg} />
          <SkeletonBlock className={css.subtitle} />
          <div className={css.cardGrid}>
            {Array.from({ length: 3 }, (_, idx) => (
              <div className={css.card} key={idx}>
                <SkeletonBlock className={css.lineWide} />
                <SkeletonBlock className={css.lineMid} />
                <SkeletonBlock className={css.lineShort} />
              </div>
            ))}
          </div>
        </div>
      </ContentSkeleton>
    );
  }

  const showSidebar = variant === "studio" || variant === "project" || variant === "admin";
  return (
    <ContentSkeleton className={css.shell} label={label}>
      <div className={css.topbar}>
        <SkeletonBlock className={css.brandMark} />
        <span className={css.topSpacer} />
        <SkeletonBlock className={css.topPill} />
        <SkeletonBlock className={css.topAvatar} />
      </div>

      {showSidebar ? (
        <div className={variant === "project" ? css.shellBodyProject : css.shellBody}>
          <div className={css.sidebar}>
            <SkeletonBlock className={css.sidebarSection} />
            {Array.from({ length: 7 }, (_, idx) => (
              <SkeletonBlock className={css.sidebarItem} key={idx} />
            ))}
            <SkeletonBlock className={css.sidebarSection} />
            {Array.from({ length: 3 }, (_, idx) => (
              <SkeletonBlock className={css.sidebarItem} key={`sub-${idx}`} />
            ))}
          </div>
          <div className={css.shellContent}>
            <div className={css.hubHeader}>
              <div className={css.hubHeaderText}>
                <SkeletonBlock className={css.titleLg} />
                <SkeletonBlock className={css.subtitle} />
              </div>
              <SkeletonBlock className={css.actionBtn} />
            </div>
            <div className={css.cardGrid}>
              {Array.from({ length: 6 }, (_, idx) => (
                <div className={css.card} key={idx}>
                  <SkeletonBlock className={css.cardMedia} />
                  <SkeletonBlock className={css.lineWide} />
                  <SkeletonBlock className={css.lineMid} />
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className={css.hubPage}>
          <div className={css.profileBanner}>
            <SkeletonBlock className={css.profileAvatarLg} />
            <div className={css.hubHeaderText}>
              <SkeletonBlock className={css.titleLg} />
              <SkeletonBlock className={css.subtitle} />
            </div>
          </div>
          <div className={css.cardGrid}>
            {Array.from({ length: 6 }, (_, idx) => (
              <div className={css.card} key={idx}>
                <SkeletonBlock className={css.cardMedia} />
                <SkeletonBlock className={css.lineWide} />
                <SkeletonBlock className={css.lineMid} />
              </div>
            ))}
          </div>
        </div>
      )}
    </ContentSkeleton>
  );
}

export function HubPageSkeleton({
  label,
  variant = "cards",
  tabs = 3,
  cols = 5,
  rows = 6,
  cards = 6,
}: {
  label: string;
  variant?: HubSkeletonVariant;
  tabs?: number;
  cols?: number;
  rows?: number;
  cards?: number;
}) {
  return (
    <ContentSkeleton className={css.hubPage} label={label}>
      {variant === "profile" ? (
        <div className={css.profileBanner}>
          <SkeletonBlock className={css.profileAvatarLg} />
          <div className={css.hubHeaderText}>
            <SkeletonBlock className={css.titleLg} />
            <SkeletonBlock className={css.subtitle} />
          </div>
          <SkeletonBlock className={css.actionBtnSm} />
        </div>
      ) : (
        <div className={css.hubHeader}>
          <div className={css.hubHeaderText}>
            <SkeletonBlock className={css.titleLg} />
            <SkeletonBlock className={css.subtitle} />
          </div>
          <SkeletonBlock className={css.actionBtn} />
        </div>
      )}

      {(variant === "cards" || variant === "table" || variant === "split" || variant === "profile") && (
        <div className={css.toolbar}>
          <div className={css.tabRow}>
            {Array.from({ length: tabs }, (_, idx) => (
              <SkeletonBlock className={css.tabItem} key={idx} />
            ))}
          </div>
          <SkeletonBlock className={css.searchBox} />
        </div>
      )}

      {(variant === "cards" || variant === "profile") && (
        <div className={css.cardGrid}>
          {Array.from({ length: cards }, (_, idx) => (
            <div className={css.card} key={idx}>
              <SkeletonBlock className={css.cardMedia} />
              <SkeletonBlock className={css.lineWide} />
              <SkeletonBlock className={css.lineMid} />
              <SkeletonBlock className={css.lineShort} />
            </div>
          ))}
        </div>
      )}

      {variant === "list" && (
        <div className={css.listRows}>
          {Array.from({ length: rows }, (_, idx) => (
            <div className={css.listRowItem} key={idx}>
              <SkeletonBlock className={css.rowAvatar} />
              <div className={css.rowCopy}>
                <SkeletonBlock className={css.lineWide} />
                <SkeletonBlock className={css.lineMid} />
              </div>
              <SkeletonBlock className={css.rowRight} />
            </div>
          ))}
        </div>
      )}

      {variant === "table" && (
        <div className={css.tableCard} style={{ "--sk-cols": cols } as CSSProperties}>
          <div className={css.tableHeaderRow}>
            {Array.from({ length: cols }, (_, cIdx) => (
              <SkeletonBlock className={css.cellHead} key={cIdx} />
            ))}
          </div>
          {Array.from({ length: rows }, (_, rIdx) => (
            <div className={css.tableRow} key={rIdx}>
              {Array.from({ length: cols }, (_, cIdx) => (
                <SkeletonBlock
                  className={cIdx === cols - 1 ? css.cellShort : css.cellLine}
                  key={cIdx}
                />
              ))}
            </div>
          ))}
        </div>
      )}

      {variant === "split" && (
        <div className={css.splitGrid}>
          <div className={css.listRows}>
            {Array.from({ length: 5 }, (_, idx) => (
              <div className={css.listRowItemCompact} key={idx}>
                <SkeletonBlock className={css.lineShort} />
                <SkeletonBlock className={css.lineWide} />
                <SkeletonBlock className={css.lineMid} />
              </div>
            ))}
          </div>
          <div className={css.panelCard}>
            <SkeletonBlock className={css.titleMd} />
            <SkeletonBlock className={css.lineShort} />
            <div className={css.chatThread}>
              {Array.from({ length: 3 }, (_, idx) => (
                <div className={`${css.chatBubble} ${idx % 2 === 1 ? css.chatBubbleEnd : ""}`} key={idx}>
                  <SkeletonBlock className={css.lineShort} />
                  <SkeletonBlock className={css.lineFull} />
                  <SkeletonBlock className={css.lineMid} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {variant === "form" && (
        <div className={css.formStack}>
          {Array.from({ length: 2 }, (_, idx) => (
            <div className={css.panelCard} key={idx}>
              <SkeletonBlock className={css.titleMd} />
              <div className={css.fieldGrid2}>
                <div className={css.fieldBlock}>
                  <SkeletonBlock className={css.fieldLabel} />
                  <SkeletonBlock className={css.fieldInput} />
                </div>
                <div className={css.fieldBlock}>
                  <SkeletonBlock className={css.fieldLabel} />
                  <SkeletonBlock className={css.fieldInput} />
                </div>
              </div>
              <div className={css.fieldBlock}>
                <SkeletonBlock className={css.fieldLabel} />
                <SkeletonBlock className={css.fieldArea} />
              </div>
            </div>
          ))}
        </div>
      )}

      {variant === "billing" && (
        <>
          <div className={css.kpiGrid}>
            {Array.from({ length: 4 }, (_, idx) => (
              <div className={css.kpiCard} key={idx}>
                <SkeletonBlock className={css.lineShort} />
                <SkeletonBlock className={css.kpiValue} />
                <SkeletonBlock className={css.lineMid} />
              </div>
            ))}
          </div>
          <div className={css.cardGrid}>
            {Array.from({ length: 4 }, (_, idx) => (
              <div className={css.panelCard} key={idx}>
                <SkeletonBlock className={css.titleMd} />
                <SkeletonBlock className={css.kpiValue} />
                <SkeletonBlock className={css.lineFull} />
                <SkeletonBlock className={css.lineMid} />
                <SkeletonBlock className={css.actionBtn} />
              </div>
            ))}
          </div>
        </>
      )}

      {variant === "dashboard" && (
        <>
          <div className={css.kpiGrid}>
            {Array.from({ length: 4 }, (_, idx) => (
              <div className={css.kpiCard} key={idx}>
                <SkeletonBlock className={css.lineShort} />
                <SkeletonBlock className={css.kpiValue} />
                <SkeletonBlock className={css.lineMid} />
              </div>
            ))}
          </div>
          <div className={css.twoCol}>
            <div className={css.panelCard}>
              <SkeletonBlock className={css.titleMd} />
              <SkeletonBlock className={css.chartBlock} />
            </div>
            <div className={css.panelCard}>
              <SkeletonBlock className={css.titleMd} />
              <SkeletonBlock className={css.chartBlock} />
            </div>
          </div>
        </>
      )}
    </ContentSkeleton>
  );
}

export function UniverseOverviewSkeleton({ label }: { label: string }) {
  return <HubPageSkeleton label={label} variant="dashboard" />;
}

export function SequencerWorkspaceSkeleton({ label }: { label: string }) {
  return (
    <ContentSkeleton className={css.sequencer} label={label}>
      <div className={css.seqBar}>
        <SkeletonBlock className={css.brandMark} />
        <SkeletonBlock className={css.tabItem} />
        <span className={css.topSpacer} />
        <SkeletonBlock className={css.actionBtnSm} />
        <SkeletonBlock className={css.actionBtnSm} />
      </div>
      <div className={css.seqMain}>
        <div className={css.seqPane}>
          <SkeletonBlock className={css.lineMid} />
          <SkeletonBlock className={css.fieldInput} />
          <div className={css.fieldGrid2}>
            {Array.from({ length: 6 }, (_, idx) => (
              <SkeletonBlock className={css.cardMedia} key={idx} />
            ))}
          </div>
        </div>
        <div className={css.seqPreview}>
          <SkeletonBlock className={css.seqStage} />
        </div>
        <div className={css.seqPaneRight}>
          <SkeletonBlock className={css.lineMid} />
          {Array.from({ length: 5 }, (_, idx) => (
            <SkeletonBlock className={css.fieldInput} key={idx} />
          ))}
        </div>
      </div>
      <div className={css.seqTimeline}>
        <SkeletonBlock className={css.lineShort} />
        {Array.from({ length: 4 }, (_, idx) => (
          <SkeletonBlock className={css.seqTrack} key={idx} />
        ))}
      </div>
    </ContentSkeleton>
  );
}

export function AuthCardSkeleton({ label }: { label: string }) {
  return (
    <ContentSkeleton className={css.centeredWrap} label={label}>
      <div className={css.centeredCard}>
        <SkeletonBlock className={css.titleMd} />
        <SkeletonBlock className={css.subtitle} />
        <div className={css.fieldBlock}>
          <SkeletonBlock className={css.fieldLabel} />
          <SkeletonBlock className={css.fieldInput} />
        </div>
        <div className={css.fieldBlock}>
          <SkeletonBlock className={css.fieldLabel} />
          <SkeletonBlock className={css.fieldInput} />
        </div>
        <SkeletonBlock className={css.fieldInput} />
      </div>
    </ContentSkeleton>
  );
}

export function CenteredCardSkeleton({ label, wide = false }: { label: string; wide?: boolean }) {
  return (
    <ContentSkeleton className={css.centeredWrap} label={label}>
      <div className={wide ? `${css.centeredCard} ${css.centeredCardWide}` : css.centeredCard}>
        <SkeletonBlock className={css.titleMd} />
        <SkeletonBlock className={css.lineFull} />
        <SkeletonBlock className={css.lineMid} />
        <SkeletonBlock className={css.actionBtn} />
      </div>
    </ContentSkeleton>
  );
}

/* Inline dynamic component skeletons */

export function HistoryTimelineSkeleton({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <ContentSkeleton className={css.historyList} label={label}>
      {Array.from({ length: rows }, (_, idx) => (
        <div className={css.historyItem} key={idx}>
          <SkeletonBlock className={css.lineShort} />
          <SkeletonBlock className={css.lineWide} />
          <SkeletonBlock className={css.lineMid} />
        </div>
      ))}
    </ContentSkeleton>
  );
}

export function TableRowsSkeleton({
  label,
  cols = 5,
  rows = 6,
}: {
  label: string;
  cols?: number;
  rows?: number;
}) {
  return (
    <ContentSkeleton className={css.tableCard} label={label}>
      <div style={{ "--sk-cols": cols } as CSSProperties}>
        <div className={css.tableHeaderRow}>
          {Array.from({ length: cols }, (_, cIdx) => (
            <SkeletonBlock className={css.cellHead} key={cIdx} />
          ))}
        </div>
        {Array.from({ length: rows }, (_, rIdx) => (
          <div className={css.tableRow} key={rIdx}>
            {Array.from({ length: cols }, (_, cIdx) => (
              <SkeletonBlock
                className={cIdx === cols - 1 ? css.cellShort : css.cellLine}
                key={cIdx}
              />
            ))}
          </div>
        ))}
      </div>
    </ContentSkeleton>
  );
}

export function ListRowsSkeleton({
  label,
  rows = 4,
  compact = false,
}: {
  label: string;
  rows?: number;
  compact?: boolean;
}) {
  return (
    <ContentSkeleton className={compact ? css.listRowsCompact : css.listRows} label={label}>
      {Array.from({ length: rows }, (_, idx) =>
        compact ? (
          <div className={css.listRowItemCompact} key={idx}>
            <SkeletonBlock className={css.lineWide} />
            <SkeletonBlock className={css.lineShort} />
          </div>
        ) : (
          <div className={css.listRowItem} key={idx}>
            <SkeletonBlock className={css.rowAvatar} />
            <div className={css.rowCopy}>
              <SkeletonBlock className={css.lineWide} />
              <SkeletonBlock className={css.lineMid} />
            </div>
            <SkeletonBlock className={css.rowRight} />
          </div>
        ),
      )}
    </ContentSkeleton>
  );
}

export function ChatThreadSkeleton({ label, messages = 3 }: { label: string; messages?: number }) {
  return (
    <ContentSkeleton className={css.chatThread} label={label}>
      {Array.from({ length: messages }, (_, idx) => (
        <div className={`${css.chatBubble} ${idx % 2 === 1 ? css.chatBubbleEnd : ""}`} key={idx}>
          <SkeletonBlock className={css.lineShort} />
          <SkeletonBlock className={css.lineFull} />
          <SkeletonBlock className={css.lineMid} />
        </div>
      ))}
    </ContentSkeleton>
  );
}

export function QuoteBreakdownSkeleton({ label }: { label: string }) {
  return (
    <ContentSkeleton className={css.quoteBox} label={label}>
      <div className={css.quoteRow}>
        <SkeletonBlock className={css.lineMid} />
        <SkeletonBlock className={css.rowRight} />
      </div>
      <div className={css.quoteRow}>
        <SkeletonBlock className={css.lineShort} />
        <SkeletonBlock className={css.rowRight} />
      </div>
    </ContentSkeleton>
  );
}

export function AnalyticsPanelsSkeleton({ label }: { label: string }) {
  return (
    <ContentSkeleton className={css.listRows} label={label}>
      <div className={css.panelCard}>
        <SkeletonBlock className={css.titleMd} />
        <SkeletonBlock className={css.chartBlock} />
      </div>
      <div className={css.twoCol}>
        <div className={css.panelCard}>
          <SkeletonBlock className={css.titleMd} />
          <SkeletonBlock className={css.chartBlock} />
        </div>
        <div className={css.panelCard}>
          <SkeletonBlock className={css.titleMd} />
          <SkeletonBlock className={css.chartBlock} />
        </div>
      </div>
    </ContentSkeleton>
  );
}

export function MediaPreviewSkeleton({
  label,
  kind = "image",
}: {
  label: string;
  kind?: "image" | "video" | "audio";
}) {
  return (
    <ContentSkeleton label={label}>
      <SkeletonBlock
        className={
          kind === "audio"
            ? css.mediaPlaceholderAudio
            : kind === "video"
              ? css.mediaPlaceholder
              : css.mediaPlaceholderSquare
        }
      />
    </ContentSkeleton>
  );
}

export function InlineTriggerSkeleton({ label }: { label: string }) {
  return (
    <ContentSkeleton label={label}>
      <SkeletonBlock className={css.inlineTrigger} />
    </ContentSkeleton>
  );
}

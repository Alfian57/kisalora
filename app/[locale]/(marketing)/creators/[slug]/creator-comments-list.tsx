"use client";

import { StudioPagination } from "@/app/studio-pagination";
import { useClientPagination } from "@/app/use-client-pagination";
import { UserAvatar } from "@/app/user-avatar";
import css from "./creator-portfolio.module.css";

export type SerializedCreatorComment = {
  key: string;
  body: string;
  createdAtIso: string;
  formattedDate: string;
  authorName: string;
  authorAvatarUrl: string | null;
};

export function CreatorCommentsList({
  comments,
  paramName = "page",
}: {
  comments: SerializedCreatorComment[];
  paramName?: string;
}) {
  const paged = useClientPagination(comments, 10, paramName);

  return (
    <>
      <div className={css.commentList}>
        {paged.items.map((comment) => (
          <article className={css.commentCard} key={comment.key}>
            <header className={css.commentHead}>
              <div className={css.commentAuthor}>
                <UserAvatar
                  name={comment.authorName}
                  avatarUrl={comment.authorAvatarUrl}
                  size={28}
                />
                <strong className={css.commentAuthorName}>
                  {comment.authorName}
                </strong>
              </div>
              <time className={css.commentTime} dateTime={comment.createdAtIso}>
                {comment.formattedDate}
              </time>
            </header>
            <p className={css.commentBody}>{comment.body}</p>
          </article>
        ))}
      </div>
      <StudioPagination
        local
        paramName={paramName}
        page={paged.pagination.page}
        totalPages={paged.pagination.totalPages}
        total={paged.pagination.total}
        pageSize={paged.pagination.pageSize}
        itemCount={paged.items.length}
      />
    </>
  );
}

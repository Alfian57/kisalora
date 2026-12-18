CREATE TABLE creator_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  slug varchar(48) NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  display_name varchar(80) NOT NULL,
  bio varchar(500) NOT NULL DEFAULT '',
  is_public boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TABLE portfolio_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES creator_profiles(id) ON DELETE CASCADE,
  universe_id uuid NOT NULL UNIQUE REFERENCES universes(id) ON DELETE CASCADE,
  slug varchar(64) NOT NULL,
  title varchar(100) NOT NULL,
  preview varchar(2400) NOT NULL,
  published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE UNIQUE INDEX portfolio_entries_profile_slug ON portfolio_entries(profile_id, slug);
--> statement-breakpoint
CREATE INDEX portfolio_entries_public_idx ON portfolio_entries(profile_id, published, created_at);
--> statement-breakpoint
CREATE TABLE portfolio_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES creator_profiles(id) ON DELETE CASCADE,
  author_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body varchar(1000) NOT NULL CHECK (length(trim(body)) > 0),
  status varchar(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at timestamptz
);
--> statement-breakpoint
CREATE INDEX portfolio_comments_review_idx ON portfolio_comments(status, created_at);
--> statement-breakpoint
CREATE TABLE portfolio_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES creator_profiles(id) ON DELETE CASCADE,
  reporter_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason varchar(24) NOT NULL CHECK (reason IN ('spam', 'copyright', 'harassment', 'privacy', 'other')),
  details varchar(1000) NOT NULL DEFAULT '',
  status varchar(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at timestamptz,
  UNIQUE (profile_id, reporter_user_id)
);
--> statement-breakpoint
CREATE INDEX portfolio_reports_review_idx ON portfolio_reports(status, created_at);

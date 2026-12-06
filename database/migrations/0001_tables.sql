CREATE TABLE tv_account (
  handle text PRIMARY KEY, salt text NOT NULL, verifier text NOT NULL,
  CHECK (handle ~ '^[a-z][a-z0-9_.-]{2,39}$')
);
CREATE TABLE tv_session (
  digest text PRIMARY KEY, actor text NOT NULL REFERENCES tv_account,
  expires timestamptz NOT NULL
);
CREATE TABLE tv_document (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id text NOT NULL REFERENCES tv_account, filename text NOT NULL,
  created timestamptz NOT NULL DEFAULT now(), removed boolean NOT NULL DEFAULT false,
  original text, preview jsonb, byte_count integer NOT NULL
);
CREATE TABLE tv_permission (
  document_id uuid NOT NULL REFERENCES tv_document, recipient text NOT NULL REFERENCES tv_account,
  level text NOT NULL CHECK (level IN ('view','download')), PRIMARY KEY(document_id,recipient)
);
CREATE INDEX tv_permission_recipient ON tv_permission(recipient);
CREATE INDEX tv_document_owner ON tv_document(owner_id);
CREATE TABLE tv_head (
  singleton integer PRIMARY KEY CHECK(singleton=1), seq bigint NOT NULL, hash text NOT NULL
);
INSERT INTO tv_head VALUES(1,0,repeat('0',64));
CREATE TABLE tv_event (
  seq bigint PRIMARY KEY, actor text, action text NOT NULL, document_id uuid,
  occurred text NOT NULL, outcome text NOT NULL, detail jsonb NOT NULL,
  previous_hash text NOT NULL, hash text NOT NULL
);
CREATE INDEX tv_event_document ON tv_event(document_id,seq DESC);

CREATE FUNCTION tv_fingerprint(n bigint, who text, verb text, doc uuid, stamp text,
    outcome text, detail jsonb, prev text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(n,who,verb,doc,stamp,outcome,detail,prev)::text,'UTF8')),'hex');
$$;
CREATE FUNCTION tv_record(who text, verb text, doc uuid, outcome text, detail jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE head tv_head%ROWTYPE; stamp text; fingerprint text;
BEGIN
  SELECT * INTO STRICT head FROM tv_head WHERE singleton=1 FOR UPDATE;
  stamp := to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
  fingerprint := tv_fingerprint(head.seq+1,who,verb,doc,stamp,outcome,detail,head.hash);
  INSERT INTO tv_event VALUES(head.seq+1,who,verb,doc,stamp,outcome,detail,head.hash,fingerprint);
  UPDATE tv_head SET seq=head.seq+1,hash=fingerprint WHERE singleton=1;
END $$;
CREATE FUNCTION tv_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit events are append-only'; END $$;
CREATE TRIGGER tv_event_freeze BEFORE UPDATE OR DELETE OR TRUNCATE ON tv_event
FOR EACH STATEMENT EXECUTE FUNCTION tv_immutable();
CREATE FUNCTION tv_verify() RETURNS boolean LANGUAGE sql STABLE AS $$
  WITH ordered AS (
    SELECT e.*, row_number() OVER (ORDER BY seq) AS expected,
      lag(hash,1,repeat('0',64)) OVER (ORDER BY seq) AS prior FROM tv_event e
  )
  SELECT NOT EXISTS (
    SELECT 1 FROM ordered WHERE seq<>expected OR prior<>previous_hash
    OR hash<>tv_fingerprint(seq,actor,action,document_id,occurred,outcome,detail,previous_hash)
  ) AND EXISTS (
    SELECT 1 FROM tv_head WHERE singleton=1 AND seq=(SELECT count(*) FROM tv_event)
    AND hash=coalesce((SELECT hash FROM tv_event ORDER BY seq DESC LIMIT 1),repeat('0',64))
  );
$$;

CREATE TABLE tv_attempt (
 handle text PRIMARY KEY, started timestamptz NOT NULL, attempts integer NOT NULL
);
CREATE FUNCTION tv_budget(name text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE used integer;
BEGIN
  INSERT INTO tv_attempt VALUES(name,now(),1) ON CONFLICT(handle) DO UPDATE
    SET attempts=CASE WHEN tv_attempt.started < now()-interval '10 minutes' THEN 1 ELSE tv_attempt.attempts+1 END,
        started=CASE WHEN tv_attempt.started < now()-interval '10 minutes' THEN now() ELSE tv_attempt.started END
    RETURNING attempts INTO used;
  RETURN used<=20;
END $$;
CREATE FUNCTION tv_register(name text, salt_in text, check_in text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO tv_account VALUES(name,salt_in,check_in) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN PERFORM tv_record(NULL,'signup',NULL,'denied',jsonb_build_object('attempted',name)); RETURN false; END IF;
  PERFORM tv_record(name,'signup',NULL,'allowed');
  RETURN true;
END $$;
CREATE FUNCTION tv_login(name text, sid text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM tv_session WHERE expires<=now();
  INSERT INTO tv_session VALUES(sid,name,now()+interval '8 hours');
  PERFORM tv_record(name,'login',NULL,'allowed');
  RETURN true;
END $$;

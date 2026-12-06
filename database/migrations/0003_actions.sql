CREATE FUNCTION tv_act(sid text, verb text, doc uuid, args jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE who text; meta record; permitted text; target text := args->>'recipient';
  lvl text := args->>'level'; result jsonb := '{}'::jsonb; details jsonb := '{}'::jsonb;
BEGIN
  SELECT actor INTO who FROM tv_session WHERE digest=sid AND expires>clock_timestamp() FOR SHARE;
  IF who IS NULL THEN
    IF doc IS NOT NULL THEN PERFORM tv_record(NULL,verb,doc,'denied'); END IF;
    RETURN jsonb_build_object('status',401,'error','Sign in to continue.');
  END IF;
  IF verb='list' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(items) ORDER BY created DESC),'[]'::jsonb) INTO result
    FROM (SELECT d.id,d.filename,d.created,d.owner_id,d.byte_count,d.removed,
        CASE WHEN d.owner_id=who THEN 'owner' ELSE p.level END AS level
      FROM tv_document d LEFT JOIN tv_permission p ON p.document_id=d.id AND p.recipient=who
      WHERE d.owner_id=who OR (p.recipient IS NOT NULL AND NOT d.removed)) items;
    RETURN jsonb_build_object('actor',who,'items',result);
  ELSIF verb='logout' THEN
    DELETE FROM tv_session WHERE digest=sid;
  ELSIF verb='upload' THEN
    INSERT INTO tv_document(owner_id,filename,original,preview,byte_count)
    VALUES(who,args->>'filename',args->>'original',args->'preview',(args->>'size')::integer)
    RETURNING id INTO doc;
    result := jsonb_build_object('id',doc);
  ELSE
    SELECT owner_id,removed,filename INTO meta FROM tv_document WHERE id=doc FOR UPDATE;
    IF FOUND THEN
      IF meta.owner_id=who THEN permitted := 'owner';
      ELSE SELECT level INTO permitted FROM tv_permission WHERE document_id=doc AND recipient=who;
      END IF;
    END IF;
    IF permitted IS NULL OR (meta.removed AND verb<>'trail') OR
      (verb='download' AND permitted NOT IN ('download','owner')) OR
      (verb IN ('share','revoke','delete','trail','sharing') AND permitted<>'owner') THEN
      PERFORM tv_record(who,verb,doc,'denied');
      RETURN jsonb_build_object('status',404,'error','Document unavailable.');
    END IF;
    CASE verb
      WHEN 'view' THEN SELECT jsonb_build_object('filename',filename,'preview',preview)
        INTO result FROM tv_document WHERE id=doc;
      WHEN 'download' THEN SELECT jsonb_build_object('filename',filename,'original',original)
        INTO result FROM tv_document WHERE id=doc;
      WHEN 'share' THEN
        IF target=who OR NOT EXISTS (SELECT 1 FROM tv_account WHERE handle=target) THEN
          PERFORM tv_record(who,verb,doc,'denied',jsonb_build_object('recipient',target));
          RETURN jsonb_build_object('status',400,'error','Choose another registered username.');
        END IF;
        INSERT INTO tv_permission VALUES(doc,target,lvl) ON CONFLICT(document_id,recipient)
          DO UPDATE SET level=excluded.level;
        details := jsonb_build_object('recipient',target,'level',lvl);
      WHEN 'revoke' THEN
        DELETE FROM tv_permission WHERE document_id=doc AND recipient=target;
        details := jsonb_build_object('recipient',target);
        IF NOT FOUND THEN
          PERFORM tv_record(who,verb,doc,'denied',details);
          RETURN jsonb_build_object('status',404,'error','No active permission.');
        END IF;
      WHEN 'delete' THEN
        UPDATE tv_document SET removed=true,original=NULL,preview=NULL WHERE id=doc;
        DELETE FROM tv_permission WHERE document_id=doc;
      WHEN 'sharing' THEN
        SELECT jsonb_build_object('grants',coalesce(jsonb_agg(to_jsonb(g) ORDER BY recipient),'[]'::jsonb))
        INTO result FROM (SELECT recipient,level FROM tv_permission WHERE document_id=doc) g;
      WHEN 'trail' THEN
        PERFORM tv_record(who,verb,doc,'allowed');
        SELECT jsonb_build_object('events',coalesce(jsonb_agg(to_jsonb(e) ORDER BY seq DESC),'[]'::jsonb),
          'verified',tv_verify()) INTO result FROM (SELECT * FROM tv_event WHERE document_id=doc AND
          (args->>'before' IS NULL OR seq<(args->>'before')::bigint) ORDER BY seq DESC LIMIT 50) e;
        RETURN result;
      ELSE RAISE EXCEPTION 'unsupported action';
    END CASE;
  END IF;
  PERFORM tv_record(who,verb,doc,'allowed',details);
  RETURN result;
END $$;

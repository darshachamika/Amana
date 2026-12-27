BEGIN;
CREATE FUNCTION amana.register_intimation() RETURNS trigger LANGUAGE plpgsql SET search_path=amana,pg_temp AS $$
BEGIN
 IF NEW.creator IS NULL THEN RAISE EXCEPTION 'Intake officer required'; END IF;
 IF NOT EXISTS (SELECT 1 FROM staff WHERE login=NEW.creator AND enabled AND role='intake') THEN RAISE EXCEPTION 'Invalid intake officer'; END IF;
 INSERT INTO checklist(claim,rule,name)
 SELECT NEW.id,version,unnest(names) FROM (SELECT * FROM checklist_rules ORDER BY version DESC LIMIT 1) x;
 IF NOT FOUND THEN RAISE EXCEPTION 'No checklist configured'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER intake_checklist AFTER INSERT ON amana.claims FOR EACH ROW EXECUTE FUNCTION amana.register_intimation();

CREATE FUNCTION amana.process_renewal(p text,period text,actor text) RETURNS void LANGUAGE plpgsql SET search_path=amana,pg_temp AS $$
DECLARE ends_on date;
BEGIN
 PERFORM 1 FROM policies WHERE id=p AND active AND balance=0 FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM staff WHERE login=actor AND enabled AND role='supervisor') OR EXISTS (SELECT 1 FROM claims WHERE policy_id=p AND handover IS NULL) THEN RAISE EXCEPTION 'Renewal blocked' USING ERRCODE='23514'; END IF;
 UPDATE policy_periods SET is_current=false WHERE policy_id=p AND id=period AND is_current RETURNING ends INTO ends_on;
 IF ends_on IS NULL THEN RAISE EXCEPTION 'Period changed' USING ERRCODE='23514'; END IF;
 INSERT INTO policy_periods(policy_id,id,starts,ends) VALUES(p,gen_random_uuid()::text,ends_on+1,(ends_on+interval '1 year')::date);
END $$;

CREATE FUNCTION amana.record_estimate_decision() RETURNS trigger LANGUAGE plpgsql SET search_path=amana,pg_temp AS $$
DECLARE target uuid;
BEGIN
 SELECT e.claim INTO target FROM estimates e JOIN claims c ON c.id=e.claim JOIN reviews r ON r.estimate=e.id
 WHERE e.id=NEW.estimate AND c.stage='under_review' AND c.creator<>NEW.actor AND e.author<>NEW.actor AND r.actor<>NEW.actor
 AND NOT EXISTS(SELECT 1 FROM estimates newer WHERE newer.claim=e.claim AND newer.version>e.version) FOR UPDATE OF c;
 IF target IS NULL OR NOT EXISTS(SELECT 1 FROM staff WHERE login=NEW.actor AND enabled AND role='supervisor') THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='23514'; END IF;
 IF NEW.outcome='changes_requested' THEN
 UPDATE claims SET stage='ready_for_estimate',assigned_officer_id=creator,pending_reason='Revise estimate' WHERE id=target;
 ELSE
 UPDATE claims SET stage='decision_recorded',assigned_officer_id=NEW.actor,pending_reason='Handover required' WHERE id=target;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER decide AFTER INSERT ON amana.decisions FOR EACH ROW EXECUTE FUNCTION amana.record_estimate_decision();

CREATE FUNCTION amana.complete_handover(target uuid,actor text) RETURNS void LANGUAGE plpgsql SET search_path=amana,pg_temp AS $$
BEGIN
 UPDATE claims SET handover=now(),pending_reason=null,next_follow_up=null WHERE id=target AND stage='decision_recorded' AND handover IS NULL AND EXISTS(SELECT 1 FROM staff WHERE login=actor AND enabled AND role='supervisor');
 IF NOT FOUND THEN RAISE EXCEPTION 'Handover blocked' USING ERRCODE='23514'; END IF;
END $$;

CREATE VIEW amana.pending_documents AS SELECT * FROM amana.document_status WHERE accepted IS NOT TRUE;
CREATE VIEW amana.renewal_exceptions AS SELECT * FROM amana.renewal_queue WHERE NOT active OR balance>0 OR outstanding>0;
CREATE VIEW amana.latest_estimate_decision AS SELECT DISTINCT ON (e.claim) e.claim,e.version,d.outcome,d.note,d.actor FROM amana.estimates e LEFT JOIN amana.decisions d ON d.estimate=e.id ORDER BY e.claim,e.version DESC;
COMMIT;

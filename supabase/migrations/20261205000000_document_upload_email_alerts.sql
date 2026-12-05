-- Alerta por correo cuando un conductor sube o resube documentos para
-- verificar, agrupada en un resumen cada 15 min (no uno por archivo: un
-- conductor sube 5-6 documentos de un tirón en la misma sesión). Mismo
-- patrón ya usado para el digest de "ruta nueva"
-- (20261102130000_route_publish_push_digest.sql): retener + un cron agrupa,
-- en vez de un aviso por evento individual.
--
-- Va por correo a soportetrive@gmail.com vía la función send-email, que usa
-- una cuenta de Resend separada (RESEND_API_KEY_ALERTAS, cuenta
-- "soportetrive", dominio trivesoft.com) de la que ya usa
-- send-contact-message, para no arriesgar una si se rota/revoca la otra.
--
-- A diferencia del digest de rutas, aquí NO hay ventana de seguridad que
-- descarte filas viejas: perderse un documento pendiente de verificar es
-- peor que avisar tarde, así que todo lo marcado se incluye sin importar
-- cuánto tiempo lleve esperando.

-- 1. Columna para saber qué documentos faltan por incluir en el próximo
--    resumen. Se agrega con default true (para que cualquier fila nueva
--    quede marcada automáticamente) y de inmediato se bajan a false las
--    filas ya existentes, para no mandar un resumen con todo el historial
--    la primera vez que corra el cron.
ALTER TABLE public.driver_documents ADD COLUMN IF NOT EXISTS pending_notification boolean NOT NULL DEFAULT true;
UPDATE public.driver_documents SET pending_notification = false WHERE pending_notification = true;

-- 2. Cualquier vez que un documento (nuevo o resubido tras un rechazo)
--    vuelve a quedar en 'verifying', se marca para avisar — independiente
--    de lo que mande el cliente en el upsert (nunca toca esta columna).
CREATE OR REPLACE FUNCTION public.mark_document_pending_notification()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'verifying' THEN
    NEW.pending_notification := true;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_document_pending_notification ON public.driver_documents;
CREATE TRIGGER trg_document_pending_notification
BEFORE INSERT OR UPDATE ON public.driver_documents
FOR EACH ROW
EXECUTE FUNCTION public.mark_document_pending_notification();

-- 3. Cada 15 min: junta lo pendiente por conductor, manda UN correo resumen
--    y solo entonces lo marca como ya avisado.
CREATE OR REPLACE FUNCTION public.dispatch_document_upload_digest()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_secret text;
  v_rows_html text := '';
  v_driver_count integer := 0;
  v_ids uuid[] := '{}';
  r record;
BEGIN
  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'webhook_secret_send_push';

  IF v_secret IS NULL THEN
    RAISE WARNING 'webhook_secret_send_push no existe en Vault; no se envía digest de documentos';
    RETURN;
  END IF;

  FOR r IN
    SELECT
      p.id AS driver_id,
      p.name AS driver_name,
      array_agg(dd.id) AS doc_ids,
      array_agg(dd.document_type ORDER BY dd.document_type) AS doc_types
    FROM public.driver_documents dd
    JOIN public.profiles p ON p.id = dd.driver_id
    WHERE dd.pending_notification
    GROUP BY p.id, p.name
  LOOP
    v_driver_count := v_driver_count + 1;
    v_ids := v_ids || r.doc_ids;
    v_rows_html := v_rows_html || format(
      '<tr><td style="padding:10px 16px;border-bottom:1px solid #eef0f4;font-size:14px;color:#101828;">%s</td><td style="padding:10px 16px;border-bottom:1px solid #eef0f4;font-size:13px;color:#667085;">%s</td></tr>',
      r.driver_name,
      array_to_string(r.doc_types, ', ')
    );
  END LOOP;

  IF v_driver_count = 0 THEN
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := 'https://iksenkkaxlmdiyeezoym.supabase.co/functions/v1/send-email',
    body := jsonb_build_object(
      'to', 'soportetrive@gmail.com',
      'subject', CASE WHEN v_driver_count = 1
        THEN '1 conductor subió documentos para revisar'
        ELSE v_driver_count || ' conductores subieron documentos para revisar' END,
      'html',
        '<!doctype html><html lang="es"><body style="margin:0;padding:0;background-color:#f4f5f7;font-family:Arial,Helvetica,sans-serif;">' ||
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f5f7;padding:32px 16px;"><tr><td align="center">' ||
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background-color:#ffffff;border-radius:16px;overflow:hidden;">' ||
        '<tr><td style="background-color:#1230B8;padding:24px 32px;"><span style="color:#ffffff;font-size:20px;font-weight:800;">Trive</span></td></tr>' ||
        '<tr><td style="padding:24px 32px 8px 32px;"><p style="margin:0 0 16px 0;font-size:15px;color:#101828;">Hay expedientes nuevos esperando verificación:</p>' ||
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' || v_rows_html || '</table></td></tr>' ||
        '<tr><td style="padding:16px 32px 28px 32px;"><a href="https://backoffice.trivesoft.com/verificacion" style="display:inline-block;background-color:#1230B8;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:12px 20px;border-radius:12px;">Ir a Verificación</a></td></tr>' ||
        '</table></td></tr></table></body></html>'
    ),
    params := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-webhook-secret', v_secret
    ),
    timeout_milliseconds := 10000
  );

  UPDATE public.driver_documents SET pending_notification = false WHERE id = ANY(v_ids);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.dispatch_document_upload_digest() FROM PUBLIC, anon, authenticated;

-- 4. Cron cada 15 minutos (mismo patrón condicional que los demás cron).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('dispatch-document-upload-digest');
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    PERFORM cron.schedule(
      'dispatch-document-upload-digest',
      '*/15 * * * *',
      'select public.dispatch_document_upload_digest()'
    );
  END IF;
END $$;

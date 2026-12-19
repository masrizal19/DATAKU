import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { isUuidFormat } from '../utils/uuid';

export { isUuidFormat };

export const MANDOR_PAUJI_UID = 'e6faa5e6-05a0-48ca-b390-bcc38453272b';
export const DEFAULT_MANDOR_USERNAME = 'PAUJI';
export const DEFAULT_MANDOR_DISPLAY_NAME = 'FAUJI';

export function resolveMandorDisplayName(
  rawName?: string | null,
  uid?: string | null,
  explicitDisplayName?: string | null
): string {
  const trimmedDisplay = String(explicitDisplayName || '').trim();
  if (trimmedDisplay && trimmedDisplay.toUpperCase() !== DEFAULT_MANDOR_USERNAME) {
    return trimmedDisplay;
  }
  const trimmedRaw = String(rawName || '').trim();
  if (trimmedRaw && trimmedRaw.toUpperCase() !== DEFAULT_MANDOR_USERNAME) {
    return trimmedRaw;
  }
  if (
    uid === MANDOR_PAUJI_UID ||
    trimmedRaw.toUpperCase() === DEFAULT_MANDOR_USERNAME ||
    !trimmedRaw
  ) {
    return DEFAULT_MANDOR_DISPLAY_NAME;
  }
  return trimmedRaw;
}

export async function getMandorUuid(currentUsername?: string): Promise<string | undefined> {
  const storedId = localStorage.getItem('dataku_mandor_id');

  const rawUname = (currentUsername || localStorage.getItem('dataku_user') || DEFAULT_MANDOR_USERNAME).trim();
  const uname = rawUname.toUpperCase() === DEFAULT_MANDOR_DISPLAY_NAME ? DEFAULT_MANDOR_USERNAME : rawUname;

  if (storedId && isUuidFormat(storedId)) {
    if (uname.toUpperCase() === DEFAULT_MANDOR_USERNAME && storedId !== MANDOR_PAUJI_UID) {
      localStorage.setItem('dataku_mandor_id', MANDOR_PAUJI_UID);
      return MANDOR_PAUJI_UID;
    }
    return storedId;
  }

  if (isSupabaseConfigured && uname) {
    try {
      const { data, error } = await supabase
        .from('mandors')
        .select('id, username, full_name')
        .or(`username.ilike.${uname},full_name.ilike.${uname}`)
        .limit(1);

      if (!error && data && data.length > 0 && isUuidFormat(data[0].id)) {
        const foundUuid =
          uname.toUpperCase() === DEFAULT_MANDOR_USERNAME ? MANDOR_PAUJI_UID : data[0].id;
        localStorage.setItem('dataku_mandor_id', foundUuid);
        return foundUuid;
      }

      const savedPin = localStorage.getItem('dataku_pin') || '1999';
      const rpcRes = await supabase.rpc('login_mandor', {
        p_username: uname,
        p_pin: savedPin
      });

      if (!rpcRes.error && rpcRes.data) {
        let rpcUuid: string | undefined;
        if (typeof rpcRes.data === 'object') {
          rpcUuid = (rpcRes.data as any).mandor?.id || (rpcRes.data as any).id;
        }
        if (rpcUuid && isUuidFormat(rpcUuid)) {
          const resolved =
            uname.toUpperCase() === DEFAULT_MANDOR_USERNAME ? MANDOR_PAUJI_UID : rpcUuid;
          localStorage.setItem('dataku_mandor_id', resolved);
          return resolved;
        }
      }
    } catch (err) {
      console.warn('[DATAKU] Could not fetch mandor UUID from database:', err);
    }
  }

  if (uname.toUpperCase() === DEFAULT_MANDOR_USERNAME) {
    localStorage.setItem('dataku_mandor_id', MANDOR_PAUJI_UID);
    return MANDOR_PAUJI_UID;
  }

  return storedId && isUuidFormat(storedId) ? storedId : undefined;
}


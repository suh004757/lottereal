export const CHECKPOINT_RESULTS = Object.freeze({
  seek:Object.freeze({conditions_checked:'찾으시는 집의 조건을 확인했어요.',no_match:'조건에 맞는 매물을 아직 찾지 못했어요.',reviewing_matches:'조건에 맞을 만한 매물을 추렸어요.'}),
  owner:Object.freeze({details_checked:'내놓으실 집의 기본 정보를 확인했어요.',waiting_documents:'확인에 필요한 서류를 기다리고 있어요.',checking_terms:'거래 조건을 다시 확인하기로 했어요.'})
});

export function readCheckpoint(kind, value) {
  if (!Object.hasOwn(CHECKPOINT_RESULTS,kind) || !value || !Object.hasOwn(CHECKPOINT_RESULTS[kind],value.result)) return null;
  const date = value.next_on;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0,10) !== date) return null;
  return {line:CHECKPOINT_RESULTS[kind][value.result],date};
}

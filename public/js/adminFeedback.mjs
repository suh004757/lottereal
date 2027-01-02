import {FEEDBACK_KINDS} from '../jamsilsari/js/feedbackModel.mjs';
import {mountAdminBoard,saveResultUnknown} from './adminBoard.mjs';

const statuses = {unread:'안 읽음',read:'읽음',resolved:'처리함'};
const sources = {index:'매물 찾기',complex:'단지',dashboard:'내 계약',guide:'사용 방법',listing:'매물 보기',login:'로그인',me:'내 계정',office:'중개사무소',request:'집 내놓기',seek:'집 구해요',terms:'이용약관',feedback:'의견 보내기'};
const kind = row => FEEDBACK_KINDS[row.kind] || '종류 미확인';
const source = row => sources[row.source_page] || '알 수 없음';
const date = new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'});
const received = row => Number.isFinite(Date.parse(row.created_at)) ? date.format(new Date(row.created_at)) : '알 수 없음';

export function mountAdminFeedback(root,api,{onChanged} = {}) {
  const list = args => api.rpc('pf_admin_list_feedback',args);
  return mountAdminBoard(root,{
    title:'사이트 의견',route:'site-feedback',statuses,newStatus:'unread',
    columns:[['title','의견 종류',kind],['date','받은 때',received],['status','상태',row => statuses[row.status]]],
    loadPage:p_offset => list({p_offset}),
    loadOne:async p_id => (await list({p_id}))[0] ?? null,
    phone:() => '',searchLabel:'의견 종류, 내용, 화면 이름',searchFields:[kind,source,row => row.content],
    detailTitle:kind,
    detailFields:row => [['내용',row.content],['의견을 보낸 화면',source(row)],['받은 때',received(row)],['상태',statuses[row.status]]],
    renderActions(row,bar,{refresh,message,button}) {
      if (row.status === 'resolved') return;
      function action(next) {
        const control = button(next === 'read' ? '읽음으로 표시' : '처리함으로 표시',async () => {
          const controls = [...bar.querySelectorAll('button')];
          controls.forEach(item => {item.disabled=true;});
          try {
            await api.rpc('pf_admin_set_feedback_status',{p_id:row.id,p_status:next});
            onChanged?.();
            await refresh();
          } catch (error) {
            if (saveResultUnknown(error)) {
              message('상태가 바뀌었는지 확인하지 못했습니다. 현재 상태를 다시 확인합니다.',true);
              await refresh();
            } else message('상태를 바꾸지 못했습니다. 다시 시도해 주세요.',true);
            controls.forEach(item => {item.disabled=false;});
          }
        });
        bar.append(control);
      }
      if (row.status === 'unread') action('read');
      action('resolved');
    },
  });
}

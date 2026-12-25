"""Writes the static design reference pages. All listings and amounts are made up."""
from pathlib import Path
from re import findall
PUBLIC_HEAD = (Path(__file__).resolve().parents[3] / 'public/jamsilsari/index.html').read_text(encoding='utf-8')
SECURITY_META = '\n'.join(findall(r'<meta (?:http-equiv="Content-Security-Policy"|name="referrer")[^>]*>', PUBLIC_HEAD))
HEAD='''<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>시안 · {t}</title>
{security}
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hahmlet:wght@500;700;800&family=IBM+Plex+Sans+KR:wght@400;500;600&display=swap">
<link rel="stylesheet" href="../../../public/jamsilsari/platform.css"><link rel="stylesheet" href="ui.css">
<style>.lake-hero{{background-image:url('../../../public/img/bg-img/slide1.jpg')}}</style></head><body>
<header class="site-head"><div class="wrap head-row"><a class="brand">잠실살이</a><nav>{n}</nav></div></header><main>'''
FOOT='''</main><footer><div class="wrap"><strong>롯데공인중개사사무소</strong><p>개업공인중개사 서봉현</p><p>중개사무소등록번호 11710-2018-00141</p><p>서울특별시 송파구 백제고분로27길 27 101호</p><p>대표전화 <a>0507-1402-5055</a></p></div></footer></body></html>'''
NAV=['매물 찾기','단지 시세','찜한 매물','집 내놓기','로그인']
def page(name,title,cur,body):
    nav=''.join(f'<a href="#"{" aria-current=page" if n==cur else ""}>{n}</a>' for n in NAV)
    Path(__file__).with_name(name).write_text(HEAD.format(t=title,n=nav,security=SECURITY_META)+body+FOOT,encoding='utf-8',newline='\n')
def hero(c=''): return f'''<section class="lake-hero{c}"><div class="wrap"><h1>잠실에서 살 집,<br> 누가 언제 확인했는지 적어 둡니다</h1><div class="complex-search"><label>단지로 집 찾기</label><input type="search" placeholder="예: 엘스, 주공5, 파크리오"></div><div class="actions"><a class="button primary">{'단지 시세 보기' if c else '매물 보기'}</a><a class="button">원하는 조건 전화로 말하기</a></div></div></section>'''
def types(on): return '<div class="types">'+''.join(f'<label><input type="radio" name="t"{" checked" if t==on else ""}><span>{t}</span></label>' for t in ['전체','매매','전세','월세','단기임대'])+'</div>'
def sel(n,v='전체',c=''): return f'<div class="field {c}"><label>{n}</label><select><option>{v}</option></select></div>'
def money(n,a='',b=''): return f'<fieldset class="field money"><span class="name">{n} (만원)</span><div class="range"><input aria-label="{n} 최소" placeholder="최소" value="{a}"><span>~</span><input aria-label="{n} 최대" placeholder="최대" value="{b}"></div></fieldset>'
def bar(on,moneys,applied=''): return f'''<div class="filter-bar"><div class="filter-top">{types(on)}<div class="filter-side"><label class="toggle"><input type="checkbox">바로 입주</label><label class="sort">정렬 <select><option>최근 확인순</option></select></label></div></div>
<div class="filter-row">{sel('단지','전체','wide')}{sel('동')}{moneys}{sel('전용면적')}{sel('방 수')}</div>{applied}</div>'''
def card(k,d,t,p,f,tag): return f'''<article class="card"><figure class="card-photo none"><span>{d}</span></figure><div class="card-body"><p class="card-kind"><strong>{k}</strong><span>{d}</span></p><h2><a>{t}</a></h2><p class="price">{p}</p><p class="fine">{f}</p><p class="checked">마지막 확인 <time>12월 24일</time></p><ul class="tags"><li class="tag only">{tag}</li></ul></div><div class="card-aside"><p class="stamp">직접 확인<b>12.24</b></p><button class="fav">찜하기</button></div></article>'''
CARDS=card('전세','잠실동','(예시) 잠실엘스 84㎡','12억 5,000만원','84.8㎡ (25.7평) · 12층 · 방 3개 / 욕실 2개 · 관리비 25만원 · 바로 입주','12월 24일 현장 방문')+card('월세','신천동','(예시) 파크리오 59㎡','보증금 3억원 · 월 180만원','59.9㎡ (18.1평) · 7층 · 방 3개 / 욕실 2개 · 관리비 20만원','집주인 의뢰')
NOTE='<p class="fine list-note">확인일은 광고주 사무소가 매물 상태를 마지막으로 확인한 날입니다. 방문 표시는 표시된 사무소가 해당 날짜에 방문한 기록으로, 잠실살이의 공식 인증이나 현재 거래 가능성·권리관계의 보증이 아닙니다.</p>'
def listing(on,m,a=''): return f'<div class="wrap"><div class="listing-head"><h2>지금 볼 수 있는 매물</h2><p id="count">2건</p></div>{bar(on,m,a)}{NOTE}<div class="cards">{CARDS}</div></div>'
page('01-list.html','매물 있음','매물 찾기',hero()+listing('전체',''))
page('02-rent.html','월세 조건','매물 찾기',listing('월세',money('보증금','10000','30000')+money('월세','','200'),'<div class="applied"><button>보증금 1억~3억원 ×</button><button>월세 200만원까지 ×</button><button class="clear">조건 모두 지우기</button></div>'))
T=[('파크리오','신천동 · 전용 84㎡','29억','11억 5,000만'),('리센츠','잠실동 · 전용 84㎡','33억 9,500만','14억'),('잠실엘스','잠실동 · 전용 84㎡','33억','13억'),('트리지움','잠실동 · 전용 84㎡','31억 7,000만','12억 8,000만'),('잠실주공5단지','잠실동 · 전용 76㎡','40억 2,700만','5억'),('레이크팰리스','잠실동 · 전용 84㎡','30억 2,500만','13억'),('잠실장미1차','신천동 · 전용 82㎡','31억 7,000만','7억'),('잠실우성','잠실동 · 전용 96㎡','33억 1,000만','7억 4,500만'),('잠실장미2차','신천동 · 전용 82㎡','32억 2,000만','7억 5,000만'),('갤러리아팰리스','잠실동 · 전용 84㎡','자료 없음','최근 10억')]
towns='<section class="towns"><h2>단지별 실거래</h2><p>최근 신고된 거래의 중간값입니다.</p><ul class="town-list">'+''.join(f'<li><a href="#"><strong>{a}</strong><span>{b}</span><span class="deal"><i>매매</i>{c}</span><span class="deal"><i>전세</i>{d}</span></a></li>' for a,b,c,d in T)+'</ul></section>'
page('03-empty.html','매물 0건','매물 찾기',hero(' compact')+f'<div class="wrap"><section class="open-soon"><div><h2>매물장을 채우는 중입니다</h2><p>찾는 조건을 알려 주시면 맞는 매물이 나오는 대로 연락드려요.</p></div><div class="actions"><a class="button primary">조건 알려주기</a><a class="button">집 내놓기</a></div></section>{towns}</div>')
v=[33.4,34.7,32.6,32.5,32.6,33.5,33.5,33.2,32.95,31.8,31.4,33.0]; lo,hi=31,35; W,H,L,B=1120,300,64,34
x=lambda i:L+(W-L-12)*i/(len(v)-1); y=lambda k:10+(H-B-10)*(hi-k)/(hi-lo)
svg=f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="월별 매매 중간값">'+''.join(f'<line class="grid" x1="{L}" x2="{W}" y1="{y(k):.0f}" y2="{y(k):.0f}"/><text x="{L-12}" y="{y(k)+4:.0f}" text-anchor="end">{k}억</text>' for k in (31,33,35))
svg+=''.join(f'<text x="{x(i):.0f}" y="{H-8}" text-anchor="{"end" if i==11 else "middle"}">{m}</text>' for i,m in enumerate(['1월','','3월','','5월','','7월','','9월','','11월','12월']) if m and i!=10)
svg+='<polyline class="line" points="'+' '.join(f'{x(i):.0f},{y(k):.0f}' for i,k in enumerate(v))+'"/>'+''.join(f'<circle class="dot" cx="{x(i):.0f}" cy="{y(k):.0f}" r="5" tabindex="0"/>' for i,k in enumerate(v))
svg+=f'<g class="tip"><rect x="{x(5)-78:.0f}" y="{y(v[5])-48:.0f}" width="156" height="32" rx="6"/><text x="{x(5):.0f}" y="{y(v[5])-27:.0f}" text-anchor="middle">6월 33억 5,000만원</text></g></svg>'
page('04-complex.html','단지 시세','단지 시세',f'''<div class="wrap"><header class="page-intro"><a class="back">전체 단지 보기</a><h1>잠실엘스</h1><p>잠실동 · 2008년 준공</p></header><div class="complex-tabs"><button aria-selected="true">매매</button><button>전세</button><button>월세</button></div>
<section class="complex-section"><h2>전용 84㎡ 월별 매매 흐름</h2><p class="fine">그 달에 신고된 거래의 중간값입니다. 거래가 3건 미만인 달은 선을 잇지 않습니다.</p><div class="chart">{svg}</div></section>
<section class="complex-section"><h2>찾는 조건을 알려주세요</h2><p>고른 조건을 문의에 미리 적어 드립니다. 바로 전송하지 않습니다.</p><div class="ask-row">{sel('찾는 전용면적','면적 전체')}<div class="field"><label>예산 상한 (만원)</label><input></div><a class="button primary">조건 알려주기</a><a class="button">전체 실거래 보기</a></div></section></div>''')
f=lambda n,i='<input>':f'<label>{n}{i}</label>'; s='<select><option>선택해 주세요</option></select>'
page('05-request.html','집 내놓기','집 내놓기',f'''<div class="wrap"><header class="intro"><h1>집 내놓기</h1><p>아는 내용만 적어 주세요. 중개사무소가 전화로 확인한 뒤 게시를 검토합니다.</p></header><div class="request-layout"><form class="panel form-stack"><fieldset><legend>1. 어떤 집인가요?</legend><div class="pair">{f('거래 방법 (필수)',s)}{f('매물 종류 (필수)',s)}{f('아파트 단지 (선택)',s)}{f('동 이름 (필수)')}</div>{f('매물 주소 (필수)')}<div class="pair">{f('면적 (㎡, 선택)')}{f('입주 희망일 (선택)','<input type="date">')}</div></fieldset><fieldset><legend>2. 가격을 알려 주세요</legend><div class="pair">{f('보증금 (만원, 필수)')}{f('월세 (만원, 필수)')}</div></fieldset></form>
<aside class="next"><h2>접수하면 이렇게 진행돼요</h2><ol><li><strong>접수</strong><span>적어 주신 내용을 중개사무소가 받습니다.</span></li><li><strong>전화 확인</strong><span>집 상태와 원하는 조건을 여쭤봅니다.</span></li><li><strong>게시 검토</strong><span>의뢰를 확인한 매물만 올립니다.</span></li></ol><a class="button">전화 0507-1402-5055</a></aside></div></div>''')
page('06-login-saved.html','로그인·찜','찜한 매물','''<div class="wrap"><header class="page-intro"><h1>찜한 매물</h1><p>이 기기에 저장한 매물과 최근 본 매물입니다.</p></header><section class="blank"><h2>아직 찜한 매물이 없어요</h2><p>마음에 드는 매물에서 찜하기를 누르면 여기에 모입니다.</p><div class="actions"><a class="button primary">매물 보러 가기</a><a class="button">단지 시세 보기</a></div></section></div><div class="narrow"><header class="page-intro"><h1>로그인</h1><p>로그인 없이 매물 목록과 상세 정보를 볼 수 있습니다.</p></header><section class="panel"><p>현재 동의 문구와 순서를 그대로 넣습니다.</p><a class="button primary" style="width:100%">구글로 계속하기</a></section></div>''')

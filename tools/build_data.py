"""One-off: turns the checked booklet extracts and Bible downloads into the app's data files.
Usage: pip install opencc-python-reimplemented; python3 tools/build_data.py      Reads sources/ and data/. The output is committed."""
import gzip,json,re,sys,os,html,unicodedata as U,collections
from opencc import OpenCC
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..');S=os.path.join(OUT,'sources');cc=OpenCC('s2tw')
J=lambda p:json.load(gzip.open(os.path.join(S,p+'.gz')) if p.startswith('src/') else open(os.path.join(S,p)))
bsb,cu1,cuv=J('src/bsb.json')['books'],J('src/cu1.json')['books'],J('src/cuv.json')['books']
en=J('en.json')
IDS=[b['id'] for b in bsb];assert IDS==[b['id'] for b in cu1]==[b['id'] for b in cuv] and len(IDS)==66
EN={b['id']:b['commonName'] if b['commonName']!='Song of Solomon' else 'Song of Songs' for b in bsb}
HANS={b['id']:U.normalize('NFKC',b['name']) for b in cu1}
HANS.update({'1JN':'约翰壹书','2JN':'约翰贰书','3JN':'约翰叁书'}) # as the booklet prints them
HANT={k:cc.convert(v) for k,v in HANS.items()}
rev={v:k for k,v in EN.items()};rev['Psalm']='PSA'
NCH={b['id']:b['numberOfChapters'] for b in bsb}
# ---- bible text: {book:[[ [verse,text],...],...]}
def txt(v):
    o=''
    for x in v['content']:
        if isinstance(x,str): t=x
        elif 'text' in x: t=x['text']
        elif 'lineBreak' in x: t='\n'
        else: continue
        if isinstance(x,dict) and x.get('poem') and o and not o.endswith('\n'): o+='\n'
        elif o and not o.endswith(('\n',' ')) and t!='\n' and o[-1]<'\u2e80' and t[:1] not in ',.;:?!’”)': o+=' '
        o+=t
    return re.sub(r'\n+','\n',re.sub(r' *\n *','\n',o)).strip()
def bible(books):
    return {b['id']:[[[v['number'],txt(v)] for v in c['chapter']['content'] if v['type']=='verse'] for c in b['chapters']] for b in books}
E_,C_,T_=bible(bsb),bible(cu1),bible(cuv)
# The Traditional edition online prints 上帝; the church uses 神, as the Simplified edition does. They differ only there.
odd=0
for b in IDS:
    for c1,c2 in zip(C_[b],T_[b]):
        sv=dict(map(tuple,c1))
        for v in c2:
            n=v[1].count('上帝')
            if n:
                if sv.get(v[0],'').count('神')-sv.get(v[0],'').count('上帝')<n: odd+=1
                v[1]=v[1].replace('上帝','神')
        for v in c1: v[1]=re.sub(r'\s+(?=神)','',v[1].replace('\u3000',' ')) 
        for v in c2: v[1]=re.sub(r'[ \u3000]+(?=神)','',v[1])
print('verses where 上帝 had no matching 神:',odd)
for n,d in(('en',E_),('hans',C_),('hant',T_)):
    os.makedirs(OUT+'/public/bible',exist_ok=True);json.dump(d,open(f'{OUT}/public/bible/{n}.json','w'),ensure_ascii=False,separators=(',',':'))
# ---- plan
def spans(b,s):
    s=s.replace('–','-').strip()
    if not s: return [[1,0,1,0]]
    o=[]
    for p in s.split(','):
        p=p.strip()
        m=re.fullmatch(r'(\d+):(\d+)-(\d+):(\d+)',p)
        if m: o.append([*map(int,m.groups())]);continue
        m=re.fullmatch(r'(\d+):(\d+)-(\d+)',p)
        if m: c,a,z=map(int,m.groups());o.append([c,a,c,z]);continue
        m=re.fullmatch(r'(\d+)-(\d+)',p)
        if m: a,z=map(int,m.groups());o.append([a,0,z,0]);continue
        a=int(p);o.append([a,0,a,0])
    for a,va,z,vz in o: assert 1<=a<=z<=NCH[b],(b,s)
    return o
def words(b,sp):
    n=0
    for a,va,z,vz in sp:
        for c in range(a,z+1):
            for num,t in E_[b][c-1]:
                if va and c==a and num<va or vz and c==z and num>vz: continue
                n+=len(t.split())
    return n
days={};cover=collections.defaultdict(set)
for d,r in en['days'].items():
    o=[]
    if r!='—':
        for p in r.split(';'):
            m=re.fullmatch(r'\s*((?:[123] )?[A-Za-z ]+?)(?: ([\d:,–\- ]+))?\s*',p);b=rev[m[1]];sp=spans(b,m[2] or '')
            for a,_,z,_ in sp: cover[b]|=set(range(a,z+1))
            o.append({'b':b,'s':sp,'m':max(1,round(words(b,sp)/200))})
    days[d]=o
print('chapters never read:',{b:sorted(set(range(1,NCH[b]+1))-cover[b]) for b in IDS if set(range(1,NCH[b]+1))-cover[b]})
# Chinese overviews and questions, by position on the page
def zw():
    pg=-1
    for l in open(os.path.join(S,'zh/zh.html')):
        if '<page' in l: pg+=1
        m=re.search(r'xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*)</word>',l)
        if m:
            x,y,X,Y=map(float,m.groups()[:4]);yield pg,(y+Y)/2,x,U.normalize('NFKC',html.unescape(m[5])) if 0 else ''.join(U.normalize('NFKC',ch) if 0x2e80<=ord(ch)<=0x2fdf else ch for ch in html.unescape(m[5]))
ws=sorted(zw());L=[]
for w in ws:
    if L and L[-1][0][0]==w[0] and abs(L[-1][0][1]-w[1])<4: L[-1].append(w)
    else: L.append([w])
zhw=[];cur=None
for l in L:
    l.sort(key=lambda w:w[2]);t=''.join(w[3] for w in l)
    if '本周概览' in t and '反思' in t and '每周' not in t:
        cur={'o':[],'r':[],'x':next(w[2] for w in l if '反思' in w[3])};zhw.append(cur)
    elif re.search(r'\d+月\d+日周|^☐|\|',t) or re.fullmatch(r'\d+',t) or '一年读经计划' in t: cur=None
    if cur:
        for w in l: (cur['r'] if w[2]>=cur['x']-3 else cur['o']).append(w[3])
fix=lambda s:s.replace('⻢','马').replace('⻓','长').replace('⻅','见').replace('⻔','门').replace('⻋','车').replace('⻛','风').replace('⻜','飞').replace('⻝','食').replace('⻩','黄').replace('⺠','民')
zhw=[{'o':fix(''.join(w['o'])),'r':fix(''.join(w['r']))} for w in zhw]
print('weeks',len(en['weeks']),len(zhw))
for w in zhw: assert w['o'].startswith('本周概览：') and w['r'].startswith('反思：'),w
weeks=[]
for a,b in zip(en['weeks'],zhw):
    o,r=b['o'][5:],b['r'][3:]
    # printing slips and a stray page banner in the extract
    o=re.sub(r'圣周$','',o).replace('\\','').replace('ˮ','”');r=re.sub(r'\?$','？',r).replace('周:','周：')
    if o[-1] not in '。？！”' or r[-1] not in '。？！”': print('CHECK END',a['end'],o[-30:],'|',r[-40:])
    weeks.append({'end':a['end'],'o':[a['o'],o,cc.convert(o)],'r':[a['r'],r,cc.convert(r)]})
rad=[c for w in weeks for s in w['o']+w['r'] for c in s if 0x2e80<=ord(c)<=0x2fdf];print('leftover radicals',rad)
# Sermon passage: the booklet says Fridays preview it. Only where Friday has one clear passage (not the Minor Prophets, Missions or November weeks).
import datetime as D
sermon=[]
for d,r in days.items():
    x=D.date.fromisoformat(d)
    if x.weekday()==4 and r and r[0]['b'] in('PHP','PHM','MAT') : sermon.append(d)
print('sermon Fridays',sermon)
books=[[b,EN[b],HANS[b],HANT[b],NCH[b]] for b in IDS]
json.dump({'books':books,'days':days,'weeks':weeks,'sermon':sermon},open(OUT+'/public/plan.json','w'),ensure_ascii=False,separators=(',',':'))
json.dump(weeks,open(os.path.join(OUT,'.cache/weeks_check.json'),'w'),ensure_ascii=False,indent=1)
print(books[:3],books[18:22]);print(sum(r['m'] for v in days.values() for r in v)/314)
# compare book+numbers with the Chinese booklet names
zh=J('zh.json');names={fix(U.normalize('NFKC',re.match(r'\s*([^\d\s]+)',p)[1])) for v in zh.values() for p in v.split(';') if re.match(r'\s*([^\d\s—]+)',p)}
print('booklet names not in ours',names-set(HANS.values()))

# ---- interface strings and book notes: key | English | Simplified; Traditional is converted
def rows(f): return [[x.strip() for x in l.split(' | ')] for l in open(os.path.join(OUT,'data',f)) if l.strip()]
st,nt=rows('strings.txt'),rows('notes.txt');assert all(len(r)==3 for r in st+nt)
fixT=lambda s:s.replace('設置','設定').replace('信息','訊息').replace('網絡','網路') if 0 else s
i18n={'t':{k:[e,z,fixT(cc.convert(z))] for k,e,z in st},'notes':{b:[e,z,cc.convert(z)] for b,e,z in nt}}
json.dump(i18n,open(OUT+'/public/i18n.json','w'),ensure_ascii=False,separators=(',',':'))
open(OUT+'/worker/books.js','w').write('// chapters in each book\nexport const BOOKS = '+json.dumps({b:NCH[b] for b in IDS}).replace('": ','":')+';\n')
open(os.path.join(OUT,'.cache/chars.txt'),'w').write(json.dumps([books,weeks,i18n],ensure_ascii=False)+'一二三四五六日年月周星期0123456789–、：')

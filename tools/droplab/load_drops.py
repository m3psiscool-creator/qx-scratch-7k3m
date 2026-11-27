import json,glob,numpy as np,collections,re
exec(open('terrain.py').read())
drops=[];cell={}
for f in sorted(glob.glob('all/*.json')):
    line=open(f,encoding='utf-8').readline()
    if not line.strip(): continue
    d=json.loads(line)
    if 'error' in d or not d['playlist'] or 'Showdown' not in d['playlist']: continue
    for x,y,z in d['ground']:
        k=(int(x//400),int(y//400)); cell[k]=max(cell.get(k,-1e9),z-77)
    for p in d['players']:
        if 'g' not in p: continue
        g=np.array(p['g'],float); te=p['t_exit']; tl=p['t_land']
        g=g[(g[:,0]>=te-.05)&(g[:,0]<=tl+.05)]
        if len(g)<30 or g[0,3]<70000 or tl-te>110 or np.diff(g[:,0]).max()>1.0: continue
        vz=g[:,6]; s=np.where(np.abs(vz+500)<6,'G',np.where(vz<-900,'D','x'))
        surf=at(g[:,1],g[:,2],sea=True)
        drops.append(dict(f=f,g=g,t=g[:,0]-te,s=s,te=te,T=tl-te,surf=surf,agl=g[:,3]-77-surf,team=p.get('team'),epic=p['epic']))
def runs(s):
    out=[];i=0
    while i<len(s):
        j=i
        while j+1<len(s) and s[j+1]==s[i]: j+=1
        if s[i]!='x' and j-i>=3:
            if out and out[-1][0]==s[i]: out[-1][2]=j
            else: out.append([s[i],i,j])
        i=j+1
    return out
for d in drops: d['r']=runs(d['s']); d['seq']=''.join(r[0] for r in d['r'])
def isopen(d,i): return cell.get((int(d['g'][i,1]//400),int(d['g'][i,2]//400)),-1e9) < d['surf'][i]+150

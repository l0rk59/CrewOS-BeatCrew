import sys, json, wave
import numpy as np
from scipy import signal
def load(path):
    w=wave.open(path); n,ch,sr=w.getnframes(),w.getnchannels(),w.getframerate()
    x=np.frombuffer(w.readframes(n),dtype='<i2').astype(np.float64)/32768
    return x.reshape(-1,ch).T,sr
def measure(path):
    x,sr=load(path); mono=x.mean(axis=0)
    rms=20*np.log10(np.sqrt(np.mean(x**2))+1e-12)
    peak=20*np.log10(np.max(np.abs(x))+1e-12)
    tp=max(20*np.log10(np.max(np.abs(signal.resample_poly(x[c],4,1)))+1e-12) for c in range(x.shape[0]))
    f,P=signal.welch(mono,sr,nperseg=16384); tot=P[f>=20].sum()
    bands=[round(100*P[(f>=a)&(f<b)].sum()/tot,1) for a,b in [(20,60),(60,120),(120,500),(500,2000),(2000,6000),(6000,sr/2)]]
    fine=[round(100*P[(f>=a)&(f<b)].sum()/tot,1) for a,b in [(20,40),(40,60),(60,90),(90,120),(120,200),(200,350),(350,500),(500,1000),(1000,2000),(2000,4000),(4000,6000),(6000,10000),(10000,16000),(16000,sr/2)]]
    mid,side=(x[0]+x[1])/2,(x[0]-x[1])/2
    win=sr*3; c=np.concatenate([[0],np.cumsum(mono**2)])
    stmax=20*np.log10(np.sqrt((c[win:]-c[:-win])/win).max()+1e-12) if len(mono)>win else rms
    return {"file":path.split('/')[-1],"sec":round(len(mono)/sr,1),"rms":round(rms,2),"peak":round(peak,1),
      "crest":round(peak-rms,1),"tp":round(tp,2),"bands":bands,"fine":fine,"centroid":int((f*P).sum()/P.sum()),
      "sideMid":round(float(np.mean(side**2)/(np.mean(mid**2)+1e-12)),3),"stMax3s":round(float(stmax),1)}
for p in sys.argv[1:]: print(json.dumps(measure(p)))

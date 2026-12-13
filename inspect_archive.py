import io,requests,zipfile,json
URL='https://geodaten.bayern.de/odd/m/2/dtkvektor/dtk50/DTK50_Vektor_QGIS.zip'
class HTTPFile(io.RawIOBase):
 def __init__(self):self.pos=0;self.size=1417292731
 def seekable(self):return True
 def seek(self,n,w=0):
  self.pos=n if w==0 else self.pos+n if w==1 else self.size+n
  return self.pos
 def tell(self):return self.pos
 def read(self,n=-1):
  n=self.size-self.pos if n<0 else min(n,self.size-self.pos)
  if n==0:return b''
  a=self.pos;b=a+n-1
  r=requests.get(URL+f'?bytes={a}-{b}',headers={'Accept-Encoding':'identity','Range':f'bytes={a}-{b}'},timeout=120)
  r.raise_for_status()
  assert r.status_code==206,(r.status_code,r.headers)
  self.pos+=len(r.content)
  return r.content
if __name__=='__main__':
 with zipfile.ZipFile(HTTPFile()) as z:
  rows=[dict(name=f.filename,size=f.file_size,compressed=f.compress_size,method=f.compress_type,offset=f.header_offset) for f in z.infolist()]
  print(json.dumps(rows,indent=2))
  open('source/archive.json','w').write(json.dumps(rows,indent=2))

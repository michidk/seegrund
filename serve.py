"""Static server for output/ (the preview): like `python3 -m http.server`, but every response says Cache-Control: no-cache,
so a browser revalidates and never keeps an old app or old lake data after a rebuild. Usage: python3 serve.py PORT"""
import functools,http.server,sys
class H(http.server.SimpleHTTPRequestHandler):
  def end_headers(self):
    self.send_header('Cache-Control','no-cache');super().end_headers()
http.server.ThreadingHTTPServer(('0.0.0.0',int(sys.argv[1])),functools.partial(H,directory=sys.argv[2] if len(sys.argv)>2 else 'output')).serve_forever()

import http.server, os, signal, subprocess, sys, time

port = sys.argv[1]
relay = None

def connect():
    global relay
    if relay is None:
        relay = subprocess.Popen(['socat','TCP-LISTEN:18932,bind=127.0.0.1,reuseaddr,fork','TCP:127.0.0.1:'+port],start_new_session=True)

class Switch(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        global relay
        print(round(time.time()*1000), self.path, flush=True)
        if self.path == '/off' and relay:
            os.killpg(relay.pid, signal.SIGTERM)
            relay.wait()
            relay = None
        elif self.path == '/ride':
            time.sleep(7)
        elif self.path == '/on':
            connect()
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'ok')

connect()
http.server.HTTPServer(('127.0.0.1',18933),Switch).serve_forever()

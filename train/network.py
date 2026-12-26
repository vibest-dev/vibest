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
        elif self.path == '/observe':
            for delay in (0.1, 0.6, 1.2, 2.2, 3):
                time.sleep(delay)
                name = str(round(1000*time.time()))
                pic = subprocess.check_output(['adb','exec-out','screencap','-p'])
                print(round(1000*time.time()), name, flush=True)
                subprocess.run(['ffmpeg','-loglevel','error','-i','-','-vf','scale=405:-2','walk-out/delay/'+name+'.png'],input=pic)
        elif self.path == '/on':
            connect()
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'ok')

connect()
http.server.HTTPServer(('127.0.0.1',18933),Switch).serve_forever()

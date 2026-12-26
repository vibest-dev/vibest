import os,tty,signal,termios
before=termios.tcgetattr(0); n=0
def block(*args):
    os.write(1,b'\x1b[H\x1b[48;2;'+[b'255;0;0',b'0;255;0'][n%2]+b'm'+b'\r\n'.join([b' '*14]*4)+b'\x1b[0m')
try:
    tty.setraw(0);signal.signal(signal.SIGWINCH,block);block()
    while os.read(0,1)==b'a': n+=1;block()
finally: termios.tcsetattr(0,termios.TCSANOW,before)

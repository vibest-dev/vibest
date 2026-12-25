# An agent that works and prints nothing.
import signal, sys
sys.stdout.write("\x1b]7501;state=working\x07thinks\r\n")
sys.stdout.flush()
signal.pause()

"""The numbers of the cabin that is being made. Which one: the environment variable CABIN_CAR."""
import json, os

HERE = os.path.dirname(os.path.abspath(__file__))
CAR = os.environ.get('CABIN_CAR', 'sedan')
CYCLE_TURN = 0.025  # radians: so much the street is turned for a rider, or it would not run straight ahead
N = json.load(open(os.path.join(HERE, CAR + '.json'), encoding='utf-8'))
CYCLE = N.get('kind') == 'cycle'  # a handlebar instead of a steering wheel, one display, and a road below
ROOFED = 'body' in N  # three wheels: with a windshield, a roof and a bench
# How far the eyes can move in the cabin when the numbers of another vehicle are typed in, m: forward and up. The
# display stays where it is, so nearer to it means further forward.
REACH = {'forward': (-0.15, 0.13), 'up': (-0.10, 0.10)} if not CYCLE else {'forward': (-0.12, 0.10), 'up': (-0.10, 0.10)}

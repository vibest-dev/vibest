# Writes the feature flags agy carries as its defaults to a file: the stand-in for Google answers with them, as with an API key.
import json, sys
data = open(sys.argv[1], "rb").read()
near = data.index(b'"enable-customization-kind-hooks": true')
at = near
while True:
    at = data.rindex(b"{\n", 0, at)
    try:
        found, end = json.JSONDecoder().raw_decode(data[at:at + 2000000].decode("latin1"))
    except ValueError:
        continue
    if "base" in found and at + end > near:
        break
flags = {**found["base"], **found["subclients"]["CLI"]}
json.dump({k: v for k, v in flags.items() if v is not None}, open(sys.argv[2], "w"))
print("flags", len(flags))

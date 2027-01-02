import pathlib
import sys
p = pathlib.Path(sys.argv[1])
text = p.read_text()
text = text.replace('soroban-sdk = "21.0.0"', 'soroban-sdk = "=21.2.0"')
text = text.replace('version = "21.0.0"', 'version = "=21.2.0"')
p.write_text(text)

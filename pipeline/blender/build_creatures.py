"""Build the wildlife: python pipeline/blender/build_creatures.py [names] [--no-render]. Modules are in creatures/."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))


def main():
    names = [a for a in sys.argv[1:] if not a.startswith("--")] or ["glimmer_ray", "silverfin", "crag_lynx", "crag_ram"]
    render = "--no-render" not in sys.argv
    for name in names:
        if name == "glimmer_ray":
            from creatures.ray import build_ray as run
        elif name == "silverfin":
            from creatures.silverfin import build_silverfin as run
        elif name == "crag_lynx":
            from creatures.lynx import build_lynx as run
        elif name == "crag_ram":
            from creatures.ram import build_ram as run
        else:
            raise SystemExit(f"unknown creature: {name}")
        run(render)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Turns the TSV TeaVM wrote during the build into names.json.

    python3 tools/fabricjs/names/tsv-to-json.py fabricjs-names.tsv out/names.json --mc 1.21.11

The TSV comes from tools/fabricjs/names/Names.java, called out of TeaVM's two alias providers
once per symbol. A build runs the compiler more than once (client, server worker, mesh worker)
and has more than one provider, so the same class shows up several times: the first alias wins
and every disagreement is reported, because two different names for one class means the table
cannot be trusted and the loader must not guess.

names.json is keyed the way a loader asks for a symbol:

    classes          net.minecraft.client.Minecraft      -> nmc_Minecraft
    instanceMethods  method_1551()V                      -> a     (one name per descriptor, shared)
    staticMethods    net/minecraft/.../X#getInstance()...-> b
    instanceFields   method_5837:I                         -> c
    staticFields     net/minecraft/.../X#field:I          -> d
    classInit        net.minecraft.client.Minecraft       -> e_0
    functions        <teavm function>                     -> f
"""
import json
import sys
from collections import OrderedDict

KINDS = ["class", "classInit", "function", "instanceMethod", "staticMethod", "instanceField", "staticField"]
SECTION = {
    "class": "classes",
    "classInit": "classInit",
    "function": "functions",
    "instanceMethod": "instanceMethods",
    "staticMethod": "staticMethods",
    "instanceField": "instanceFields",
    "staticField": "staticFields",
}


def main(argv):
    args = [a for a in argv[1:]]
    out_path = None
    meta = {}
    paths = []
    i = 0
    while i < len(args):
        a = args[i]
        if a in ("--mc", "--teavm", "--source"):
            meta[a.lstrip("-")] = args[i + 1]
            i += 2
            continue
        if a == "-o":
            out_path = args[i + 1]
            i += 2
            continue
        paths.append(a)
        i += 1

    if not paths:
        sys.exit("usage: tsv-to-json.py fabricjs-names.tsv [-o names.json] [--mc 1.21.11] [--teavm 0.13.1]")

    sections = {SECTION[k]: OrderedDict() for k in KINDS}
    seen_alias = {SECTION[k]: {} for k in KINDS}
    conflicts = []
    lines = 0

    for path in paths:
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.rstrip("\n")
                if not line:
                    continue
                parts = line.split("\t")
                if len(parts) != 3:
                    continue
                kind, symbol, alias = parts
                section = SECTION.get(kind)
                if section is None:
                    continue
                lines += 1
                target = sections[section]
                if symbol in target:
                    if target[symbol] != alias:
                        conflicts.append((section, symbol, target[symbol], alias))
                    continue
                other = seen_alias[section].get(alias)
                target[symbol] = alias
                seen_alias[section][alias] = symbol
                if other is not None and other != symbol:
                    conflicts.append((section, symbol, other, alias))

    if not sections["classes"]:
        sys.exit("no classes in the table: the TeaVM patch did not run, or the build did not reach it")

    doc = OrderedDict()
    doc["format"] = 1
    for k, v in meta.items():
        doc[k] = v
    for section in ("classes", "classInit", "functions", "instanceMethods", "staticMethods",
                    "instanceFields", "staticFields"):
        doc[section] = OrderedDict(sorted(sections[section].items()))

    text = json.dumps(doc, indent=1) + "\n"
    if out_path:
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(text)
    else:
        sys.stdout.write(text)

    print("names: %d lines -> %s" % (lines, ", ".join(
        "%s %d" % (s, len(doc[s])) for s in ("classes", "instanceMethods", "staticMethods", "instanceFields"))))

    if conflicts:
        print("names: %d disagreements (first alias kept)" % len(conflicts), file=sys.stderr)
        for section, symbol, was, now in conflicts[:10]:
            print("  %s %s: %s and %s" % (section, symbol, was, now), file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv)

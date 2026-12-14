"""DRF-01 — Fase 5, Etapa 2 completa no Blender 5.2 headless (Fases A, B, C e D).

Uso:
  blender.exe --background --python-exit-code 1 --python drf-v2/tools/blender/drf01_etapa2.py -- --phase A
  blender.exe --background --python-exit-code 1 --python drf-v2/tools/blender/drf01_etapa2.py -- --phase B
  blender.exe --background --python-exit-code 1 --python drf-v2/tools/blender/drf01_etapa2.py -- --phase C
  blender.exe --background --python-exit-code 1 --python drf-v2/tools/blender/drf01_etapa2.py -- --phase D

Sistema de coordenadas (preservado da blocagem de proporcao aprovada):
  - Blender (Z-up): origem (0, 0, 0) no chao, centro entre eixos; frente +X; esquerda +Y; cima +Z.
  - GLB / Three.js (export_yup=True): origem (0, 0, 0) no chao, centro entre eixos; frente +X; cima +Y; direita +Z.

Medidas reais fixas (M16-REFERENCIAS §1.1 / 2026):
  - Comprimento: 5.600 m (X em [-2.640, +2.960])
  - Largura:     1.900 m (Y em [-0.950, +0.950])
  - Entre-eixos: 3.400 m (eixo dianteiro X=+1.700, traseiro X=-1.700)
  - Rodas:       diametro 0.710 m (aro 18", diant. 0.280 m, tras. 0.375 m)
  - Altura:      0.990 m (topo da camera T)
"""
import argparse
import hashlib
import json
import math
import os
import shutil
import struct
import sys
import tempfile

sys.dont_write_bytecode = True

import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Euler, Matrix, Vector  # noqa: E402

# ---------------------------------------------------------------------------
# Constantes dimensionais fixas (metros) — base drf01-blocagem-prop
# ---------------------------------------------------------------------------
TARGET_LENGTH = 5.600
TARGET_WIDTH = 1.900
TARGET_WHEELBASE = 3.400
TARGET_WHEEL_D = 0.710
TARGET_HEIGHT = 0.990

X_FRONT_AXLE = TARGET_WHEELBASE * 0.5   # +1.700
X_REAR_AXLE = -TARGET_WHEELBASE * 0.5   # -1.700
X_FRONT_TIP = 2.960                     # overhang dianteiro 1.260 m
X_REAR_TIP = -2.640                     # overhang traseiro  0.940 m

WHEEL_R = TARGET_WHEEL_D * 0.5          # 0.355 m
RIM_R = 0.2286                          # aro 18" = 0.4572 m / 2
TYRE_W_FRONT = 0.280
TYRE_W_REAR = 0.375
WHEEL_CY_FRONT = TARGET_WIDTH * 0.5 - TYRE_W_FRONT * 0.5  # 0.810
WHEEL_CY_REAR = TARGET_WIDTH * 0.5 - TYRE_W_REAR * 0.5    # 0.7625

MAX_SHOW_TRIS = 60000
LEVE_MIN_TRIS = 3000
LEVE_MAX_TRIS = 5000

# Pivos de animacao (Blender Z-up; em Three.js Y-up: (x, z, -y), giro em Z = -rotY_Blender)
PIVOT_FRONT_FLAP = Vector((2.755, 0.0, 0.135))
PIVOT_REAR_FLAP = Vector((-2.625, 0.0, 0.918))

# Angulos de teste da aero ativa (rotacao em torno do eixo +Y no Blender)
# Z-mode: alta carga (pose padrao/exportada = 0 deg)
# X-mode: baixa resistencia (flaps abrem/achatam)
AERO_FRONT_XMODE_DEG = -13.0   # Blender rotY = -13 deg -> Three.js rotZ = +13 deg
AERO_REAR_XMODE_DEG = -22.0    # Blender rotY = -22 deg -> Three.js rotZ = +22 deg

OUT_DIR_DEFAULT = r"C:\Users\davir\drf-ia3d\drf01\fase5"
PROP_GLB_DEFAULT = os.path.join(OUT_DIR_DEFAULT, "drf01-blocagem-prop.glb")
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_DRFV2_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
FONT_BARLOW_DEFAULT = os.path.join(
    REPO_DRFV2_DIR, "public", "fonts", "drf", "barlow-condensed-latin-700.woff2"
)

DEFAULT_CAR_NUMBER = "14"
DEFAULT_STRIPE_COLOR = "#17a7b8"
DEFAULT_SUFFIX = "-r3"

# ---------------------------------------------------------------------------
# Curvas-mestre (herdadas da blocagem de proporcao R3 aprovada)
# ---------------------------------------------------------------------------
NOSE_STATIONS_CTRL = [
    # (x, half_width, z_bottom, z_top, power)
    (2.69, 0.088, 0.186, 0.258, 2.2),
    (2.63, 0.124, 0.174, 0.286, 2.6),
    (2.48, 0.162, 0.166, 0.342, 2.8),
    (2.22, 0.200, 0.158, 0.424, 3.0),
    (1.90, 0.234, 0.150, 0.508, 3.2),
    (1.58, 0.264, 0.140, 0.576, 3.4),
    (1.22, 0.294, 0.118, 0.624, 3.6),
    (0.88, 0.310, 0.095, 0.638, 3.7),
    (0.56, 0.316, 0.078, 0.644, 3.7),
]

SIDEPOD_STATIONS_CTRL = [
    # (x, y_in, y_shoulder, y_lower, z_bot, z_undercut, z_shoulder, z_top_in)
    (0.49, 0.305, 0.748, 0.702, 0.556, 0.562, 0.594, 0.610),
    (0.36, 0.312, 0.808, 0.338, 0.138, 0.448, 0.608, 0.628),
    (0.14, 0.318, 0.824, 0.326, 0.088, 0.436, 0.614, 0.636),
    (-0.22, 0.320, 0.822, 0.332, 0.086, 0.418, 0.606, 0.630),
    (-0.62, 0.308, 0.784, 0.362, 0.088, 0.375, 0.566, 0.604),
    (-1.04, 0.276, 0.690, 0.380, 0.095, 0.314, 0.486, 0.540),
    (-1.45, 0.218, 0.528, 0.332, 0.112, 0.252, 0.390, 0.445),
    (-1.80, 0.146, 0.330, 0.232, 0.142, 0.222, 0.315, 0.358),
    (-2.06, 0.086, 0.180, 0.142, 0.178, 0.222, 0.270, 0.298),
]

COVER_STATIONS_CTRL = [
    # (x, w_bot, w_top, z_bot, z_top)
    (-0.30, 0.338, 0.160, 0.40, 0.930),
    (-0.40, 0.352, 0.182, 0.36, 0.954),
    (-0.72, 0.356, 0.178, 0.30, 0.935),
    (-1.08, 0.336, 0.155, 0.26, 0.875),
    (-1.45, 0.290, 0.122, 0.22, 0.770),
    (-1.80, 0.222, 0.088, 0.21, 0.630),
    (-2.08, 0.140, 0.058, 0.22, 0.480),
    (-2.26, 0.076, 0.034, 0.24, 0.370),
]

FLOOR_STATIONS_CTRL = [
    # (x, half_width, z_bottom, z_top) — compartilhada entre show car e versao leve
    (0.86, 0.305, 0.042, 0.078),
    (0.72, 0.600, 0.040, 0.074),
    (0.54, 0.805, 0.040, 0.072),
    (0.18, 0.830, 0.042, 0.074),
    (-0.38, 0.830, 0.046, 0.078),
    (-0.88, 0.810, 0.052, 0.082),
    (-1.22, 0.765, 0.056, 0.086),
    (-1.34, 0.560, 0.068, 0.102),
    (-1.68, 0.535, 0.118, 0.150),
    (-2.00, 0.510, 0.178, 0.210),
    (-2.28, 0.472, 0.228, 0.256),
]


# ---------------------------------------------------------------------------
# CLI e utilitarios de cena / materiais
# ---------------------------------------------------------------------------
def parse_cli():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="DRF-01 Etapa 2 — Fases A, B, C e D")
    p.add_argument("--phase", required=True, choices=["A", "B", "C", "D"])
    p.add_argument("--out-dir", default=OUT_DIR_DEFAULT)
    p.add_argument("--prop-glb", default=PROP_GLB_DEFAULT)
    p.add_argument("--font", default=FONT_BARLOW_DEFAULT)
    p.add_argument("--number", default=DEFAULT_CAR_NUMBER, help="Numero do carro nos decals (padrao: 14)")
    p.add_argument("--stripe-color", default=DEFAULT_STRIPE_COLOR, help="Cor hex da faixa primaria (padrao: #17a7b8)")
    p.add_argument("--suffix", default=DEFAULT_SUFFIX, help="Sufixo dos arquivos de saida (padrao: -r2)")
    p.add_argument("--tile-w", type=int, default=800)
    p.add_argument("--tile-h", type=int, default=600)
    return p.parse_args(argv)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb_to_linear(c):
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(hex_str, alpha=1.0):
    h = hex_str.lstrip("#")
    r = srgb_to_linear(int(h[0:2], 16) / 255.0)
    g = srgb_to_linear(int(h[2:4], 16) / 255.0)
    b = srgb_to_linear(int(h[4:6], 16) / 255.0)
    return (r, g, b, alpha)


def make_material(name, rgba, metallic=0.0, roughness=0.50, emission=None, coat=0.0):
    mat = bpy.data.materials.new(name)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if coat > 0.0 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.18
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = emission[0]
        bsdf.inputs["Emission Strength"].default_value = emission[1]
    return mat


def make_decal_material(name, image_path):
    mat = bpy.data.materials.new(name)
    if mat.node_tree is None:
        mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Metallic"].default_value = 0.02
    bsdf.inputs["Roughness"].default_value = 0.36

    tex = nt.nodes.new("ShaderNodeTexImage")
    img = bpy.data.images.load(image_path, check_existing=True)
    img.colorspace_settings.name = "sRGB"
    img.pack()
    tex.image = img
    tex.extension = "CLIP"

    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])

    if hasattr(mat, "blend_method"):
        try:
            mat.blend_method = "BLEND"
        except Exception:
            pass
    return mat


def create_materials(livery="clay", decal_png=None, stripe_color=DEFAULT_STRIPE_COLOR):
    """Cria paleta de materiais: 'clay' (Fases A/B) ou 'd4b' (Fases C/D pintura tricolor)."""
    if livery == "clay":
        return {
            "body": make_material("mat_body_grey", (0.38, 0.40, 0.43, 1.0), metallic=0.10, roughness=0.40),
            "carbon": make_material("mat_carbon_grey", (0.13, 0.14, 0.16, 1.0), metallic=0.10, roughness=0.44),
            "tyre": make_material("mat_tyre_rubber", (0.045, 0.045, 0.052, 1.0), metallic=0.0, roughness=0.84),
            "rim": make_material("mat_rim_metal", (0.20, 0.21, 0.24, 1.0), metallic=0.78, roughness=0.30),
            "disc": make_material("mat_brake_disc", (0.14, 0.14, 0.15, 1.0), metallic=0.45, roughness=0.46),
            "caliper": make_material("mat_brake_caliper", (0.24, 0.25, 0.28, 1.0), metallic=0.72, roughness=0.34),
            "centerlock": make_material("mat_centerlock", (0.12, 0.13, 0.15, 1.0), metallic=0.84, roughness=0.26),
            "susp": make_material("mat_susp_dark", (0.10, 0.11, 0.13, 1.0), metallic=0.30, roughness=0.42),
            "stripe_primary": make_material("mat_livery_stripe_primary", hex_rgba(stripe_color), metallic=0.05, roughness=0.34),
            "stripe_secondary": make_material("mat_livery_stripe_secondary", hex_rgba("#f1f1ee"), metallic=0.02, roughness=0.38),
            "cavity": make_material("mat_intake_cavity", (0.015, 0.015, 0.020, 1.0), metallic=0.0, roughness=0.94),
            "ers_led": make_material("mat_ers_indicator", (0.12, 0.82, 0.26, 1.0), roughness=0.25,
                                     emission=((0.12, 0.90, 0.28, 1.0), 2.4)),
            "rain_led": make_material("mat_rain_light", (0.85, 0.06, 0.05, 1.0), roughness=0.25,
                                      emission=((0.95, 0.08, 0.06, 1.0), 1.8)),
            "mirror": make_material("mat_mirror_glass", (0.06, 0.07, 0.09, 1.0), metallic=0.95, roughness=0.06),
            "screen": make_material("mat_wheel_screen", (0.04, 0.12, 0.18, 1.0), roughness=0.15,
                                    emission=((0.08, 0.24, 0.35, 1.0), 0.7)),
        }

    # Pintura D4 B "Tricolor de faixa": preto fosco + carbono + faixa primaria parametrizada + branca
    mats = {
        "body": make_material("mat_body_matte", hex_rgba("#191b1f"), metallic=0.06, roughness=0.58),
        "carbon": make_material("mat_carbon", hex_rgba("#24272d"), metallic=0.16, roughness=0.38, coat=0.22),
        "tyre": make_material("mat_tyre_rubber", hex_rgba("#16171a"), metallic=0.0, roughness=0.84),
        "rim": make_material("mat_rim_metal", hex_rgba("#383c44"), metallic=0.84, roughness=0.28),
        "disc": make_material("mat_brake_disc", hex_rgba("#44474e"), metallic=0.52, roughness=0.45),
        "caliper": make_material("mat_brake_caliper", hex_rgba("#6e141c"), metallic=0.45, roughness=0.38),
        "centerlock": make_material("mat_centerlock", hex_rgba("#23262c"), metallic=0.86, roughness=0.26),
        "susp": make_material("mat_susp_dark", hex_rgba("#1e2025"), metallic=0.28, roughness=0.42),
        "stripe_primary": make_material("mat_livery_stripe_primary", hex_rgba(stripe_color), metallic=0.06, roughness=0.34, coat=0.15),
        "stripe_secondary": make_material("mat_livery_stripe_secondary", hex_rgba("#f1f1ee"), metallic=0.02, roughness=0.38, coat=0.10),
        "cavity": make_material("mat_intake_cavity", hex_rgba("#090a0c"), metallic=0.0, roughness=0.95),
        "ers_led": make_material("mat_ers_indicator", (0.10, 0.85, 0.25, 1.0), roughness=0.22,
                                 emission=((0.10, 0.92, 0.28, 1.0), 2.8)),
        "rain_led": make_material("mat_rain_light", (0.88, 0.06, 0.05, 1.0), roughness=0.22,
                                  emission=((0.96, 0.07, 0.05, 1.0), 2.2)),
        "mirror": make_material("mat_mirror_glass", (0.05, 0.06, 0.08, 1.0), metallic=0.96, roughness=0.05),
        "screen": make_material("mat_wheel_screen", (0.04, 0.14, 0.22, 1.0), roughness=0.14,
                                emission=((0.08, 0.28, 0.42, 1.0), 0.9)),
    }
    if decal_png and os.path.isfile(decal_png):
        mats["decals"] = make_decal_material("mat_livery_decals", decal_png)
    return mats


def create_empty(name, location=(0.0, 0.0, 0.0), parent=None):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = "PLAIN_AXES"
    obj.empty_display_size = 0.15
    obj.location = Vector(location)
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def link_mesh_object(name, bm, mats, sharp_deg=35.0, smooth=True, origin=None, parent=None, keep_uv=False):
    """Converte bmesh em Object Blender com suavizacao, UV e opcionalmente pivo deslocado."""
    if not keep_uv:
        bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    if origin is not None:
        orig_v = Vector(origin)
        for v in bm.verts:
            v.co -= orig_v
    else:
        orig_v = Vector((0.0, 0.0, 0.0))

    if not keep_uv:
        uv_layer = bm.loops.layers.uv.verify()
        for f in bm.faces:
            n = f.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for loop in f.loops:
                co = loop.vert.co + orig_v
                if az >= ax and az >= ay:
                    loop[uv_layer].uv = (co.x * 0.25 + 0.5, co.y * 0.25 + 0.5)
                elif ay >= ax:
                    loop[uv_layer].uv = (co.x * 0.25 + 0.5, co.z * 0.5)
                else:
                    loop[uv_layer].uv = (co.y * 0.5 + 0.5, co.z * 0.5)

    for f in bm.faces:
        f.smooth = smooth
    if sharp_deg is not None and smooth:
        limit = math.radians(sharp_deg)
        for e in bm.edges:
            if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > limit:
                e.smooth = False

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    if isinstance(mats, (list, tuple)):
        for m in mats:
            me.materials.append(m)
    else:
        me.materials.append(mats)

    obj = bpy.data.objects.new(name, me)
    if parent is not None:
        obj.parent = parent
        obj.location = orig_v - parent.location
    else:
        obj.location = orig_v
    bpy.context.scene.collection.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# Primitivas de modelagem parametrica (loft, spline, airfoil, bevel leve)
# ---------------------------------------------------------------------------
def catmull_rom_resample(rows, subdivisions=3):
    if subdivisions <= 1 or len(rows) < 2:
        return [tuple(r) for r in rows]
    arr = [np.array(r, dtype=np.float64) for r in rows]
    n = len(arr)
    out = []
    for i in range(n - 1):
        p0 = arr[max(0, i - 1)]
        p1 = arr[i]
        p2 = arr[i + 1]
        p3 = arr[min(n - 1, i + 2)]
        steps = subdivisions if i < n - 2 else subdivisions + 1
        for k in range(steps):
            t = k / subdivisions
            t2 = t * t
            t3 = t2 * t
            val = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            out.append(tuple(val.tolist()))
    return out


def superellipse_ring(x, cy, cz, ry, rz, power=2.4, n_pts=32, top_flat=0.0, bottom_flat=0.0):
    pts = []
    for i in range(n_pts):
        ang = 2.0 * math.pi * i / n_pts
        ca = math.cos(ang)
        sa = math.sin(ang)
        sy = math.copysign(abs(ca) ** (2.0 / power), ca)
        sz = math.copysign(abs(sa) ** (2.0 / power), sa)
        if sa > 0 and top_flat > 0:
            sz = min(sz, 1.0 - top_flat * (1.0 - abs(ca)))
        if sa < 0 and bottom_flat > 0:
            sz = max(sz, -1.0 + bottom_flat * (1.0 - abs(ca)))
        pts.append(Vector((x, cy + sy * ry, cz + sz * rz)))
    return pts


def add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0, closed_ring=True):
    vert_rings = [[bm.verts.new(p) for p in ring] for ring in rings]
    n = len(vert_rings[0])
    new_faces = []
    for r0, r1 in zip(vert_rings[:-1], vert_rings[1:]):
        count = n if closed_ring else n - 1
        for i in range(count):
            j = (i + 1) % n
            try:
                f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
                f.material_index = mat_idx
                new_faces.append(f)
            except ValueError:
                pass
    if cap_start and closed_ring and len(vert_rings[0]) >= 3:
        try:
            f = bm.faces.new(list(reversed(vert_rings[0])))
            f.material_index = mat_idx
            new_faces.append(f)
        except ValueError:
            pass
    if cap_end and closed_ring and len(vert_rings[-1]) >= 3:
        try:
            f = bm.faces.new(vert_rings[-1])
            f.material_index = mat_idx
            new_faces.append(f)
        except ValueError:
            pass
    return vert_rings, new_faces


def apply_light_bevel(bm, faces, offset=0.0018, segments=1):
    """Aplica bevel leve apenas nas arestas vivas das faces informadas (clamp_overlap=True)."""
    if offset <= 0.0 or not faces:
        return
    edge_set = set()
    for f in faces:
        if not f.is_valid:
            continue
        for e in f.edges:
            if e.is_valid and len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(32.0):
                edge_set.add(e)
    if not edge_set:
        return
    try:
        bmesh.ops.bevel(
            bm,
            geom=list(edge_set),
            offset=offset,
            offset_type="OFFSET",
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    except Exception:
        pass


def add_tube(bm, points, radius_a, radius_b=None, n_seg=14, cap=True, mat_idx=0, up_hint=Vector((0, 0, 1))):
    if radius_b is None:
        radius_b = radius_a
    rings = []
    pts = [Vector(p) for p in points]
    for idx, p in enumerate(pts):
        if idx == 0:
            tangent = (pts[1] - pts[0]).normalized()
        elif idx == len(pts) - 1:
            tangent = (pts[-1] - pts[-2]).normalized()
        else:
            tangent = (pts[idx + 1] - pts[idx - 1]).normalized()
        hint = up_hint if abs(tangent.dot(up_hint)) < 0.92 else Vector((1, 0, 0))
        side = tangent.cross(hint).normalized()
        up = side.cross(tangent).normalized()
        ra = radius_a[idx] if isinstance(radius_a, (list, tuple)) else radius_a
        rb = radius_b[idx] if isinstance(radius_b, (list, tuple)) else radius_b
        ring = []
        for k in range(n_seg):
            ang = 2.0 * math.pi * k / n_seg
            ring.append(p + side * (math.cos(ang) * ra) + up * (math.sin(ang) * rb))
        rings.append(ring)
    return add_loft(bm, rings, cap_start=cap, cap_end=cap, mat_idx=mat_idx)


def airfoil_points(chord, thickness, camber=0.06, n_side=11):
    pts_top = []
    pts_bot = []
    for i in range(n_side + 1):
        beta = math.pi * i / n_side
        u = 0.5 * (1.0 - math.cos(beta))
        yt = 5.0 * thickness * (
            0.2969 * math.sqrt(max(u, 1e-6)) - 0.1260 * u - 0.3516 * u**2 + 0.2843 * u**3 - 0.1015 * u**4
        )
        yc = camber * 4.0 * u * (1.0 - u)
        pts_top.append((u * chord, yc * chord + yt * chord))
        pts_bot.append((u * chord, yc * chord - yt * chord))
    return pts_top + list(reversed(pts_bot[1:-1]))


def add_wing_element(bm, y_stations, x_le_fn, z_le_fn, chord_fn, aoa_deg_fn, thickness=0.08, camber=-0.05,
                     n_side=10, mat_idx=0):
    rings = []
    for y in y_stations:
        x_le = x_le_fn(y)
        z_le = z_le_fn(y)
        chord = chord_fn(y)
        aoa = math.radians(aoa_deg_fn(y))
        ca, sa = math.cos(aoa), math.sin(aoa)
        profile = airfoil_points(chord, thickness, camber=camber, n_side=n_side)
        ring = []
        for u, w in profile:
            dx = -u * ca - w * sa
            dz = u * sa + w * ca
            ring.append(Vector((x_le + dx, y, z_le + dz)))
        rings.append(ring)
    return add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=mat_idx)


def add_box(bm, center, size, mat_idx=0, rot_euler=None, bevel_width=0.0):
    mat = Matrix.Translation(center)
    if rot_euler is not None:
        mat = mat @ rot_euler.to_matrix().to_4x4()
    mat = mat @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = set(res["verts"])
    faces = []
    for f in bm.faces:
        if all(v in verts for v in f.verts):
            f.material_index = mat_idx
            faces.append(f)
    if bevel_width > 0.0:
        apply_light_bevel(bm, faces, offset=bevel_width, segments=1)
    return faces


def add_extruded_plate_y(bm, xz_poly, y_center, thickness, mat_idx=0, bevel_width=0.0):
    half = thickness * 0.5
    r0 = [Vector((x, y_center - half, z)) for (x, z) in xz_poly]
    r1 = [Vector((x, y_center + half, z)) for (x, z) in xz_poly]
    _, faces = add_loft(bm, [r0, r1], cap_start=True, cap_end=True, mat_idx=mat_idx)
    if bevel_width > 0.0:
        apply_light_bevel(bm, faces, offset=min(bevel_width, thickness * 0.30), segments=1)
    return faces


def add_extruded_plate_z(bm, xy_poly, z_bot, z_top, mat_idx=0, bevel_width=0.0):
    r0 = [Vector((x, y, z_bot)) for (x, y) in xy_poly]
    r1 = [Vector((x, y, z_top)) for (x, y) in xy_poly]
    _, faces = add_loft(bm, [r0, r1], cap_start=True, cap_end=True, mat_idx=mat_idx)
    if bevel_width > 0.0:
        apply_light_bevel(bm, faces, offset=min(bevel_width, abs(z_top - z_bot) * 0.30), segments=1)
    return faces


def mirror_bmesh_y(bm):
    src_verts = bm.verts[:]
    src_faces = bm.faces[:]
    vmap = {v: bm.verts.new(Vector((v.co.x, -v.co.y, v.co.z))) for v in src_verts}
    for f in src_faces:
        try:
            nf = bm.faces.new([vmap[v] for v in reversed(f.verts)])
            nf.material_index = f.material_index
        except ValueError:
            pass


def interp_ctrl(ctrl, x_val):
    """Interpola linearmente uma tabela ordenada decrescentemente em X."""
    if x_val >= ctrl[0][0]:
        return ctrl[0]
    if x_val <= ctrl[-1][0]:
        return ctrl[-1]
    for a, b in zip(ctrl[:-1], ctrl[1:]):
        if a[0] >= x_val >= b[0]:
            t = (a[0] - x_val) / max(1e-6, a[0] - b[0])
            return tuple(a[i] * (1.0 - t) + b[i] * t for i in range(len(a)))
    return ctrl[-1]


# ---------------------------------------------------------------------------
# Atlas de decals (Fase C): renderizado no Blender com Barlow Condensed Bold
# ---------------------------------------------------------------------------
def generate_decal_atlas(out_png_path, font_path, car_number=DEFAULT_CAR_NUMBER, stripe_color=DEFAULT_STRIPE_COLOR):
    """Gera textura RGBA 1024x512 com numero do carro, 'REC/PE' e 'DRF Data' usando fonte livre do projeto."""
    if not os.path.isfile(font_path):
        raise SystemExit(f"Fonte nao encontrada: {font_path}")

    clear_scene()
    scene = bpy.context.scene
    for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue

    scene.render.resolution_x = 1024
    scene.render.resolution_y = 512
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"

    font_data = bpy.data.fonts.load(font_path)
    mat_white = make_material("decal_ink_white", (1.0, 1.0, 1.0, 1.0), roughness=0.5,
                              emission=((1.0, 1.0, 1.0, 1.0), 1.0))
    mat_accent = make_material("decal_ink_accent", hex_rgba(stripe_color), roughness=0.5,
                               emission=(hex_rgba(stripe_color), 1.0))

    # Camera ortografica cobrindo X in [-1.0, +1.0] (2.0 m), Y in [-0.5, +0.5] (1.0 m) -> UV 0..1
    cam = bpy.data.objects.new("atlas_cam", bpy.data.cameras.new("atlas_cam"))
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = 2.0
    cam.location = (0.0, 0.0, 2.0)
    cam.rotation_euler = (0.0, 0.0, 0.0)
    scene.collection.objects.link(cam)
    scene.camera = cam

    def add_text_label(txt, cx, cy, size, mat, shear=0.0, space_char=1.02):
        curve = bpy.data.curves.new(name=f"txt_{txt}", type="FONT")
        curve.body = txt
        curve.font = font_data
        curve.size = size
        curve.align_x = "CENTER"
        curve.align_y = "CENTER"
        curve.shear = shear
        curve.space_character = space_char
        obj = bpy.data.objects.new(name=f"obj_{txt}", object_data=curve)
        obj.location = (cx, cy, 0.0)
        obj.data.materials.append(mat)
        scene.collection.objects.link(obj)
        return obj

    # Celula 1 (superior esquerda, u in [0.02..0.46], v in [0.52..0.98]): numero do carro (padrao "14")
    # Em mundo: X = 2*u - 1, Y = v - 0.5 -> centro u=0.24 => X=-0.52; v=0.75 => Y=+0.25
    add_text_label(str(car_number), -0.52, 0.255, 0.42, mat_white, shear=0.14, space_char=0.96)
    # Filete fino na cor da faixa sob o numero (reforca identidade tricolor sem marca)
    bm_bar = bmesh.new()
    add_box(bm_bar, Vector((-0.52, 0.065, -0.01)), (0.42, 0.022, 0.005), mat_idx=0)
    link_mesh_object("bar_num", bm_bar, [mat_accent], smooth=False)

    # Celula 2 (superior direita, u in [0.50..0.98], v in [0.52..0.98]): "REC/PE"
    # centro u=0.74 => X=+0.48; v=0.75 => Y=+0.25
    add_text_label("REC/PE", 0.48, 0.25, 0.27, mat_white, shear=0.08, space_char=1.06)

    # Celula 3 (metade inferior inteira, u in [0.02..0.98], v in [0.02..0.48]): "DRF Data"
    # centro u=0.50 => X=0.0; v=0.25 => Y=-0.25
    add_text_label("DRF Data", 0.0, -0.25, 0.36, mat_white, shear=0.09, space_char=1.04)

    os.makedirs(os.path.dirname(os.path.abspath(out_png_path)), exist_ok=True)
    scene.render.filepath = out_png_path
    bpy.ops.render.render(write_still=True)

    digest = hashlib.sha256()
    with open(out_png_path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return {
        "path": os.path.abspath(out_png_path),
        "width": 1024,
        "height": 512,
        "bytes": os.path.getsize(out_png_path),
        "sha256": digest.hexdigest(),
        "car_number": str(car_number),
        "stripe_color": stripe_color,
        "font_name": font_data.name,
        "font_path": os.path.abspath(font_path),
        "font_license": "SIL Open Font License 1.1 (Barlow Condensed)",
    }


# ---------------------------------------------------------------------------
# Construcao refinada das pecas (Fases A, B e C)
# ---------------------------------------------------------------------------
def build_nose(mats, parent=None):
    bm = bmesh.new()
    stations = catmull_rom_resample(NOSE_STATIONS_CTRL, subdivisions=3)
    rings = []
    for x, hw, zb, zt, pw in stations:
        cz = 0.5 * (zb + zt)
        rz = 0.5 * (zt - zb)
        rings.append(superellipse_ring(x, 0.0, cz, hw, rz, power=max(2.0, pw), n_pts=32,
                                       top_flat=0.12, bottom_flat=0.16))
    add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0)

    # Abertura frontal de ventilacao do piloto na ponta do bico (borda chanfrada + cavidade)
    add_box(bm, Vector((2.685, 0.0, 0.220)), (0.018, 0.080, 0.024), mat_idx=1, bevel_width=0.002)
    # Painel discreto da tampa de acesso no bico (estreito e rente a curvatura superior)
    add_box(bm, Vector((2.16, 0.0, 0.427)), (0.12, 0.095, 0.004), mat_idx=2,
            rot_euler=Euler((0.0, math.radians(-15.5), 0.0)), bevel_width=0.001)

    return link_mesh_object("nose", bm, [mats["body"], mats["cavity"], mats["carbon"]],
                            sharp_deg=42.0, parent=parent)


def build_monocoque(mats, parent=None):
    bm = bmesh.new()

    lower_ctrl = [
        (0.58, 0.316, 0.076, 0.398),
        (0.28, 0.326, 0.052, 0.384),
        (-0.02, 0.334, 0.046, 0.380),
        (-0.32, 0.334, 0.048, 0.402),
        (-0.56, 0.328, 0.052, 0.488),
    ]
    lower_stations = catmull_rom_resample(lower_ctrl, subdivisions=3)
    rings_low = [
        superellipse_ring(x, 0.0, 0.5 * (zb + zt), hw, 0.5 * (zt - zb), power=3.6, n_pts=28, bottom_flat=0.18)
        for x, hw, zb, zt in lower_stations
    ]
    add_loft(bm, rings_low, cap_start=True, cap_end=True, mat_idx=0)

    side_ctrl = [
        (0.58, 0.000, 0.316, 0.36, 0.644),
        (0.44, 0.148, 0.322, 0.36, 0.638),
        (0.24, 0.210, 0.332, 0.35, 0.626),
        (0.02, 0.224, 0.338, 0.35, 0.618),
        (-0.18, 0.216, 0.338, 0.35, 0.635),
        (-0.34, 0.178, 0.336, 0.36, 0.672),
        (-0.46, 0.000, 0.332, 0.39, 0.702),
    ]
    side_stations = catmull_rom_resample(side_ctrl, subdivisions=3)
    for sign in (1.0, -1.0):
        wall_rings = []
        for x, yin, yout, zb, zt in side_stations:
            yin = max(0.0, yin)
            ym = 0.5 * (yin + yout)
            hy = max(0.026, 0.5 * (yout - yin))
            wall_rings.append(superellipse_ring(x, sign * ym, 0.5 * (zb + zt), hy, 0.5 * (zt - zb),
                                                power=2.8, n_pts=20))
        add_loft(bm, wall_rings, cap_start=True, cap_end=True, mat_idx=0)

    # Interior do cockpit: banco esculpido + headrest + volante F1 detalhado com tela
    seat_pts = [
        (0.22, 0.182, 0.14, 0.19),
        (-0.04, 0.188, 0.18, 0.30),
        (-0.28, 0.182, 0.34, 0.58),
    ]
    seat_rings = [superellipse_ring(x, 0.0, 0.5 * (zb + zt), hw, 0.5 * (zt - zb), power=2.6, n_pts=16)
                  for x, hw, zb, zt in seat_pts]
    add_loft(bm, seat_rings, cap_start=True, cap_end=True, mat_idx=1)

    # Headrest envolvente com espuma acolchoada
    hr_rings = [
        superellipse_ring(-0.22, 0.0, 0.588, 0.174, 0.068, power=2.8, n_pts=18),
        superellipse_ring(-0.36, 0.0, 0.618, 0.162, 0.072, power=2.8, n_pts=18),
    ]
    add_loft(bm, hr_rings, cap_start=True, cap_end=True, mat_idx=1)

    # Volante F1: corpo principal chanfrado + tela central emissiva + manoplas + coluna
    add_box(bm, Vector((0.30, 0.0, 0.492)), (0.028, 0.245, 0.118), mat_idx=1, bevel_width=0.004)
    add_box(bm, Vector((0.284, 0.0, 0.506)), (0.006, 0.105, 0.056), mat_idx=2, bevel_width=0.001)
    for sign in (1.0, -1.0):
        add_tube(bm, [
            Vector((0.30, sign * 0.122, 0.440)),
            Vector((0.30, sign * 0.132, 0.492)),
            Vector((0.30, sign * 0.122, 0.542)),
        ], 0.014, 0.016, n_seg=10, mat_idx=1)
    add_tube(bm, [Vector((0.315, 0.0, 0.492)), Vector((0.50, 0.0, 0.482))], 0.017, n_seg=10, mat_idx=1)

    return link_mesh_object("monocoque", bm, [mats["body"], mats["carbon"], mats["screen"]],
                            sharp_deg=38.0, parent=parent)


def build_engine_cover(mats, parent=None):
    """Cobertura do motor + airbox chanfrado + shark fin + camera T refinada + espelhos ERS + luz chuva."""
    bm = bmesh.new()

    cover_stations = catmull_rom_resample(COVER_STATIONS_CTRL, subdivisions=3)
    rings = []
    n_pts = 28
    for x, wb, wt, zb, zt in cover_stations:
        ring = []
        for i in range(n_pts):
            ang = 2.0 * math.pi * i / n_pts
            ca = math.cos(ang)
            sa = math.sin(ang)
            t_h = 0.5 * (sa + 1.0)
            w = wb * (1.0 - t_h) + wt * t_h
            sy = math.copysign(abs(ca) ** 0.78, ca)
            sz = math.copysign(abs(sa) ** 0.86, sa)
            ring.append(Vector((x, sy * w, 0.5 * (zb + zt) + sz * 0.5 * (zt - zb))))
        rings.append(ring)
    add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0)

    # Boca do airbox com aro aerodinamico chanfrado + cavidade profunda + divisoria interna
    lip_rings = [
        superellipse_ring(-0.256, 0.0, 0.832, 0.128, 0.110, power=2.5, n_pts=28),
        superellipse_ring(-0.285, 0.0, 0.834, 0.148, 0.123, power=2.5, n_pts=28),
        superellipse_ring(-0.345, 0.0, 0.836, 0.157, 0.127, power=2.5, n_pts=28),
        superellipse_ring(-0.410, 0.0, 0.836, 0.159, 0.128, power=2.5, n_pts=28),
    ]
    add_loft(bm, lip_rings, cap_start=False, cap_end=True, mat_idx=0)

    intake_rings = [
        superellipse_ring(-0.254, 0.0, 0.832, 0.114, 0.098, power=2.5, n_pts=28),
        superellipse_ring(-0.445, 0.0, 0.832, 0.088, 0.078, power=2.5, n_pts=28),
    ]
    add_loft(bm, intake_rings, cap_start=True, cap_end=True, mat_idx=2)
    # Divisoria horizontal interna do airbox (estrutura roll hoop)
    add_box(bm, Vector((-0.310, 0.0, 0.818)), (0.110, 0.180, 0.010), mat_idx=1)

    # Barbatana dorsal (shark fin) com bevel leve na borda superior
    fin_poly = [
        (-0.46, 0.950),
        (-1.12, 0.902),
        (-1.74, 0.785),
        (-1.92, 0.560),
        (-1.38, 0.700),
        (-0.66, 0.858),
    ]
    add_extruded_plate_y(bm, fin_poly, 0.0, 0.013, mat_idx=0, bevel_width=0.0025)

    # Camera T refinada no topo do roll hoop (topo exato em Z = 0.990 m)
    # Pedestal em perfil de lagrima + travessa chanfrada + lentes frontais/traseiras nas pontas
    add_tube(bm, [Vector((-0.42, 0.0, 0.944)), Vector((-0.42, 0.0, 0.976))],
             0.013, 0.032, n_seg=14, mat_idx=1, up_hint=Vector((1, 0, 0)))
    add_box(bm, Vector((-0.42, 0.0, 0.981)), (0.068, 0.244, 0.018), mat_idx=1, bevel_width=0.003)
    for sign in (1.0, -1.0):
        # Pontas de lente da camera T (Z_max <= 0.990)
        add_box(bm, Vector((-0.386, sign * 0.104, 0.981)), (0.008, 0.022, 0.012), mat_idx=2)
        add_box(bm, Vector((-0.454, sign * 0.104, 0.981)), (0.008, 0.022, 0.012), mat_idx=2)
        add_box(bm, Vector((-0.420, sign * 0.123, 0.981)), (0.044, 0.006, 0.014), mat_idx=5)

    # Estrutura traseira de impacto (rear crash structure) + luz traseira de chuva LED
    crash_rings = [
        superellipse_ring(-2.15, 0.0, 0.295, 0.072, 0.058, power=3.0, n_pts=18),
        superellipse_ring(-2.455, 0.0, 0.285, 0.044, 0.048, power=3.0, n_pts=18),
    ]
    add_loft(bm, crash_rings, cap_start=True, cap_end=True, mat_idx=1)
    # Luz de chuva traseira (bloco LED vertical encaixado em X = -2.46)
    add_box(bm, Vector((-2.458, 0.0, 0.285)), (0.012, 0.022, 0.054), mat_idx=4, bevel_width=0.002)

    # Espelhos laterais aerodinamicos refinados com vidro escuro + ponto de luz ERS (2026 C3.7.5)
    for sign in (1.0, -1.0):
        # Haste principal horizontal (monocoque -> espelho)
        add_tube(bm, [
            Vector((0.36, sign * 0.322, 0.610)),
            Vector((0.36, sign * 0.490, 0.636)),
            Vector((0.35, sign * 0.610, 0.648)),
        ], 0.010, 0.005, n_seg=10, mat_idx=1)
        # Haste vertical secundaria (espelho -> ombro do sidepod)
        add_tube(bm, [
            Vector((0.33, sign * 0.610, 0.636)),
            Vector((0.31, sign * 0.610, 0.585)),
        ], 0.007, 0.004, n_seg=10, mat_idx=1)
        # Carcaca esculpida do espelho
        m_rings = [
            superellipse_ring(0.418, sign * 0.625, 0.650, 0.050, 0.016, power=2.6, n_pts=18),
            superellipse_ring(0.368, sign * 0.630, 0.652, 0.072, 0.026, power=2.8, n_pts=18),
            superellipse_ring(0.305, sign * 0.630, 0.652, 0.068, 0.024, power=2.8, n_pts=18),
            superellipse_ring(0.288, sign * 0.630, 0.652, 0.062, 0.022, power=2.8, n_pts=18),
        ]
        add_loft(bm, m_rings, cap_start=True, cap_end=True, mat_idx=0)
        # Aleta aerodinamica superior envolvendo a carcaca do espelho (detalhe F1 2026)
        shroud_poly = [
            (0.405, sign * 0.575),
            (0.395, sign * 0.695),
            (0.300, sign * 0.692),
            (0.305, sign * 0.575),
        ]
        if sign < 0:
            shroud_poly = list(reversed(shroud_poly))
        add_extruded_plate_z(bm, shroud_poly, 0.680, 0.686, mat_idx=1, bevel_width=0.001)
        # Lente/vidro reflexivo interno voltado para o piloto (face traseira X = 0.286)
        add_box(bm, Vector((0.287, sign * 0.630, 0.652)), (0.004, 0.114, 0.036), mat_idx=5)
        # Ponto de luz lateral ERS bem definido na face externa do espelho
        add_box(bm, Vector((0.352, sign * 0.702, 0.652)), (0.048, 0.008, 0.011), mat_idx=3, bevel_width=0.0015)

    return link_mesh_object(
        "engine_cover",
        bm,
        [mats["body"], mats["carbon"], mats["cavity"], mats["ers_led"], mats["rain_led"], mats["mirror"]],
        sharp_deg=38.0,
        parent=parent,
    )


def build_sidepods(mats, parent=None):
    """Sidepods refinados com undercut profundo, boca s77, louvres sutis e wake boards 2026."""
    bm = bmesh.new()

    sp_stations = catmull_rom_resample(SIDEPOD_STATIONS_CTRL, subdivisions=3)

    rings = []
    for x, yin, ysh, ylo, zbot, zund, zsh, zti in sp_stations:
        z_lip = zund + 0.24 * (zsh - zund)
        pts = [
            Vector((x, yin, zbot)),
            Vector((x, 0.5 * (yin + ylo), zbot)),
            Vector((x, ylo, zbot + 0.010)),
            Vector((x, ylo * 0.98 + ysh * 0.02, 0.45 * zbot + 0.55 * zund)),
            Vector((x, ylo * 0.94 + ysh * 0.06, zund - 0.015)),
            Vector((x, ylo * 0.55 + ysh * 0.45, zund + 0.05 * (zsh - zund))),
            Vector((x, ylo * 0.10 + ysh * 0.90, z_lip - 0.018)),
            Vector((x, ysh * 0.995, z_lip + 0.010)),
            Vector((x, ysh, z_lip + 0.45 * (zsh - z_lip))),
            Vector((x, ysh * 0.990, zsh - 0.016)),
            Vector((x, ysh * 0.91, zsh + 0.006)),
            Vector((x, ysh * 0.72 + yin * 0.28, zsh + 0.018)),
            Vector((x, ysh * 0.46 + yin * 0.54, 0.5 * (zsh + zti) + 0.010)),
            Vector((x, ysh * 0.22 + yin * 0.78, zti)),
            Vector((x, yin, zti)),
            Vector((x, yin, 0.66 * zti + 0.34 * zbot)),
            Vector((x, yin, 0.33 * zti + 0.67 * zbot)),
        ]
        rings.append(pts)
    add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0)

    # Boca escura do radiador sob o overbite do labio superior (s77) + divisoria horizontal
    inlet_rings = [
        superellipse_ring(0.452, 0.556, 0.514, 0.208, 0.062, power=3.8, n_pts=24),
        superellipse_ring(0.205, 0.538, 0.492, 0.184, 0.056, power=3.8, n_pts=24),
    ]
    add_loft(bm, inlet_rings, cap_start=True, cap_end=True, mat_idx=2)
    add_box(bm, Vector((0.395, 0.552, 0.510)), (0.095, 0.365, 0.007), mat_idx=1)

    # Forro estrutural de carbono no fundo do canal do undercut (envelope suave ate coke-bottle)
    undercut_liner = []
    for x, yin, ysh, ylo, zbot, zund, zsh, zti in sp_stations:
        if x > 0.35 or x < -1.52:
            continue
        t_tail = min(1.0, max(0.0, (x + 1.52) / 0.55))
        t_head = min(1.0, max(0.0, (0.36 - x) / 0.10))
        t_env = t_tail * t_tail * (3.0 - 2.0 * t_tail) * t_head
        z_top_liner = zbot + 0.016 + (zund - 0.018 - (zbot + 0.016)) * t_env
        y_out_liner = ylo + 0.008 * t_env
        undercut_liner.append([
            Vector((x, yin, zbot + 0.010)),
            Vector((x, y_out_liner, zbot + 0.014)),
            Vector((x, y_out_liner + 0.006 * t_env, z_top_liner)),
            Vector((x, yin, z_top_liner)),
        ])
    if len(undercut_liner) >= 2:
        add_loft(bm, undercut_liner, cap_start=True, cap_end=True, mat_idx=1)

    # Louvres discretos de resfriamento no dorso superior do sidepod (5 ranhuras escuras)
    for lx in (-0.36, -0.44, -0.52, -0.60, -0.68):
        row = interp_ctrl(SIDEPOD_STATIONS_CTRL, lx)
        _, yin, ysh, _, _, _, zsh, zti = row
        ym = 0.52 * ysh + 0.48 * yin
        zm = 0.5 * (zsh + zti) + 0.014
        add_box(bm, Vector((lx, ym, zm)), (0.022, 0.145, 0.005), mat_idx=2,
                rot_euler=Euler((math.radians(-6.0), math.radians(-10.0), 0.0)))

    # Placas de esteira (wake boards / in-washing boards 2026) refinadas com 3 elementos chanfrados
    wb_outer = [
        (0.76, 0.076),
        (0.73, 0.242),
        (0.62, 0.280),
        (0.54, 0.264),
        (0.51, 0.074),
    ]
    add_extruded_plate_y(bm, wb_outer, 0.812, 0.009, mat_idx=1, bevel_width=0.002)

    wb_mid = [
        (0.71, 0.076),
        (0.68, 0.222),
        (0.58, 0.236),
        (0.54, 0.074),
    ]
    add_extruded_plate_y(bm, wb_mid, 0.728, 0.008, mat_idx=1, bevel_width=0.0018)

    wb_inner = [
        (0.66, 0.076),
        (0.63, 0.192),
        (0.56, 0.198),
        (0.54, 0.074),
    ]
    add_extruded_plate_y(bm, wb_inner, 0.648, 0.007, mat_idx=1, bevel_width=0.0015)

    # Travessa horizontal ligando os 3 wake boards no topo (detalhe rigido 2026)
    wb_bridge = [
        (0.68, 0.645),
        (0.68, 0.816),
        (0.61, 0.816),
        (0.61, 0.645),
    ]
    add_extruded_plate_z(bm, wb_bridge, 0.194, 0.201, mat_idx=1, bevel_width=0.001)

    mirror_bmesh_y(bm)
    return link_mesh_object("sidepods", bm, [mats["body"], mats["carbon"], mats["cavity"]],
                            sharp_deg=32.0, parent=parent)


def build_floor(mats, parent=None):
    """Assoalho 2026 com edge wing detalhada e difusor traseiro com strakes internos."""
    bm = bmesh.new()

    rings = []
    for x, hw, zb, zt in FLOOR_STATIONS_CTRL:
        rings.append([
            Vector((x, -hw, zb + 0.008)),
            Vector((x, -hw * 0.85, zb)),
            Vector((x, 0.0, zb)),
            Vector((x, hw * 0.85, zb)),
            Vector((x, hw, zb + 0.008)),
            Vector((x, hw, zt)),
            Vector((x, hw * 0.85, zt + 0.006)),
            Vector((x, 0.0, zt + 0.008)),
            Vector((x, -hw * 0.85, zt + 0.006)),
            Vector((x, -hw, zt)),
        ])
    add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0)

    for sign in (1.0, -1.0):
        # Borda externa do assoalho (floor edge wing) com bevel leve
        edge_strip = [
            (0.46, 0.068),
            (0.42, 0.108),
            (-0.78, 0.114),
            (-1.16, 0.098),
            (-1.16, 0.066),
        ]
        add_extruded_plate_y(bm, edge_strip, sign * 0.828, 0.012, mat_idx=0, bevel_width=0.002)

        # Pequenos tirantes de suporte da edge wing
        for sx in (0.15, -0.35, -0.82):
            add_box(bm, Vector((sx, sign * 0.815, 0.092)), (0.014, 0.026, 0.018), mat_idx=0)

        # Paredes laterais do difusor traseiro
        diff_wall = [
            (-1.35, 0.068),
            (-2.26, 0.072),
            (-2.26, 0.252),
            (-1.35, 0.105),
        ]
        add_extruded_plate_y(bm, diff_wall, sign * 0.502, 0.014, mat_idx=0, bevel_width=0.002)

        # Strakes verticais internos do difusor (2 por lado)
        for dy in (0.17, 0.34):
            strake = [
                (-1.55, 0.074),
                (-2.24, 0.078),
                (-2.24, 0.228),
                (-1.55, 0.112),
            ]
            add_extruded_plate_y(bm, strake, sign * dy, 0.007, mat_idx=0, bevel_width=0.001)

    return link_mesh_object("floor", bm, [mats["carbon"]], sharp_deg=30.0, parent=parent)


def build_halo(mats, parent=None):
    """Halo estrutural com 3 fixacoes reais, perfil aerodinamico suave e carenagens nas bases."""
    bm = bmesh.new()

    n_arc = 44
    arc_pts = []
    arc_ra = []
    arc_rb = []
    for i in range(n_arc + 1):
        s = -1.0 + 2.0 * i / n_arc
        a = abs(s)
        x = 0.34 - 0.69 * (a ** 1.55)
        y = math.copysign(0.308 * math.sin(a * math.pi * 0.68), s)
        if a > 0.72:
            t_back = (a - 0.72) / 0.28
            y = math.copysign(0.308 * math.sin(0.72 * math.pi * 0.68) * (1.0 - t_back) + 0.260 * t_back, s)
        if a < 0.55:
            z = 0.818 + 0.012 * math.sin(a / 0.55 * math.pi * 0.5)
        else:
            t_d = (a - 0.55) / 0.45
            z = 0.830 - 0.178 * (t_d ** 1.65)
        arc_pts.append(Vector((x, y, z)))
        arc_ra.append(0.024 - 0.003 * a)
        arc_rb.append(0.030 - 0.004 * a)

    add_tube(bm, arc_pts, arc_ra, arc_rb, n_seg=20, cap=True, mat_idx=0)

    pillar_pts = [
        Vector((0.575, 0.0, 0.606)),
        Vector((0.515, 0.0, 0.676)),
        Vector((0.435, 0.0, 0.755)),
        Vector((0.352, 0.0, 0.812)),
    ]
    add_tube(bm, pillar_pts, [0.024, 0.019, 0.017, 0.020], [0.040, 0.035, 0.031, 0.026],
             n_seg=20, cap=True, mat_idx=0, up_hint=Vector((0, 1, 0)))

    # Fixacao dianteira no monocoque
    f_rings = [
        superellipse_ring(0.620, 0.0, 0.616, 0.030, 0.018, power=2.6, n_pts=16),
        superellipse_ring(0.560, 0.0, 0.624, 0.038, 0.024, power=2.6, n_pts=16),
        superellipse_ring(0.515, 0.0, 0.618, 0.032, 0.020, power=2.6, n_pts=16),
    ]
    add_loft(bm, f_rings, cap_start=True, cap_end=True, mat_idx=0)

    # Fixacoes traseiras esquerda e direita
    for sign in (1.0, -1.0):
        r_rings = [
            superellipse_ring(-0.305, sign * 0.260, 0.656, 0.030, 0.024, power=2.6, n_pts=16),
            superellipse_ring(-0.350, sign * 0.260, 0.654, 0.034, 0.026, power=2.6, n_pts=16),
            superellipse_ring(-0.405, sign * 0.258, 0.650, 0.026, 0.020, power=2.6, n_pts=16),
        ]
        add_loft(bm, r_rings, cap_start=True, cap_end=True, mat_idx=0)

    return link_mesh_object("halo", bm, [mats["carbon"]], sharp_deg=45.0, parent=parent)


# ---------------------------------------------------------------------------
# Asas dianteira e traseira (separadas em parte fixa e flap movel p/ Fase B/C)
# ---------------------------------------------------------------------------
def _fw_main_x_le(y, y_half=0.926):
    ay2 = (y / y_half) ** 2
    return X_FRONT_TIP - 0.026 * ay2 - 0.006 * (ay2 * ay2)


def _fw_main_z_le(y, y_half=0.926):
    ay2 = (y / y_half) ** 2
    return 0.086 + 0.024 * ay2


def _fw_main_chord(y, y_half=0.926):
    ay2 = (y / y_half) ** 2
    return 0.232 - 0.024 * ay2


def _fw_main_aoa(y, y_half=0.926):
    ay2 = (y / y_half) ** 2
    return 4.0 + 3.0 * ay2


def build_front_wing_parts(mats, split_flap=False, parent_main=None):
    """Asa dianteira 3 perfis com flaps em 2 estagios + separadores + endplates chanfrados."""
    y_half = 0.926
    bm_main = bmesh.new()
    bm_flap = bmesh.new() if split_flap else bm_main

    # Perfil 1: Mainplane continuo (estatico)
    y_main = np.linspace(-y_half, y_half, 45)
    add_wing_element(bm_main, y_main, _fw_main_x_le, _fw_main_z_le, _fw_main_chord, _fw_main_aoa,
                     thickness=0.076, camber=-0.042, n_side=11, mat_idx=0)

    # Flaps em 2 estagios (Perfis 2 e 3) — folga limpa de 3 mm dos pilones e 6 mm dos endplates
    for sign in (1.0, -1.0):
        ys = np.linspace(0.110, 0.918, 22) * sign
        if sign < 0:
            ys = ys[::-1]

        def f1_x(y):
            return _fw_main_x_le(y) - _fw_main_chord(y) * 0.80

        def f1_z(y):
            ay2 = (y / y_half) ** 2
            t_in = min(1.0, max(0.0, (abs(y) - 0.110) / 0.15))
            return _fw_main_z_le(y) + 0.036 + 0.010 * (t_in * t_in * (3.0 - 2.0 * t_in)) + 0.012 * ay2

        def f1_c(y):
            ay2 = (y / y_half) ** 2
            return 0.148 - 0.016 * ay2

        def f1_aoa(y):
            ay2 = (y / y_half) ** 2
            return 14.0 + 5.0 * ay2

        add_wing_element(bm_flap, ys, f1_x, f1_z, f1_c, f1_aoa,
                         thickness=0.068, camber=-0.048, n_side=10, mat_idx=1)

        def f2_x(y):
            return f1_x(y) - f1_c(y) * 0.78

        def f2_z(y):
            ay2 = (y / y_half) ** 2
            t_in = min(1.0, max(0.0, (abs(y) - 0.110) / 0.16))
            return f1_z(y) + 0.038 + 0.012 * (t_in * t_in * (3.0 - 2.0 * t_in)) + 0.016 * ay2

        def f2_c(y):
            ay2 = (y / y_half) ** 2
            return 0.120 - 0.014 * ay2

        def f2_aoa(y):
            ay2 = (y / y_half) ** 2
            return 24.0 + 6.0 * ay2

        add_wing_element(bm_flap, ys, f2_x, f2_z, f2_c, f2_aoa,
                         thickness=0.062, camber=-0.048, n_side=10, mat_idx=0)

        # Separadores de fenda (slot-gap separators) entre Estagio 1 e Estagio 2 (giram com o flap)
        for sy in (0.28, 0.52, 0.76):
            y_pos = sign * sy
            x1 = f2_x(y_pos)
            z1 = f1_z(y_pos) + 0.014
            z2 = f2_z(y_pos) + 0.008
            sep = [
                (x1 + 0.025, z1),
                (x1 - 0.018, z2),
                (x1 - 0.028, z2 - 0.006),
                (x1 + 0.015, z1 - 0.006),
            ]
            add_extruded_plate_y(bm_flap, sep, y_pos, 0.0035, mat_idx=0)

        # Atuador/adjuster discreto do flap ativo (um por lado)
        y_adj = sign * 0.40
        add_box(bm_flap, Vector((f1_x(y_adj) - 0.06, y_adj, f1_z(y_adj) + 0.028)),
                (0.046, 0.014, 0.018), mat_idx=0, bevel_width=0.002)

        # Pilones de ligacao ao bico (estaticos)
        pylon_poly = [
            (2.74, 0.090),
            (2.65, 0.195),
            (2.50, 0.205),
            (2.58, 0.090),
        ]
        add_extruded_plate_y(bm_main, pylon_poly, sign * 0.102, 0.011, mat_idx=0, bevel_width=0.0018)

        # Endplate dianteiro fino com bevel leve
        ep_poly = [
            (2.926, 0.092),
            (2.915, 0.172),
            (2.860, 0.242),
            (2.775, 0.284),
            (2.655, 0.294),
            (2.548, 0.280),
            (2.510, 0.205),
            (2.510, 0.120),
            (2.655, 0.094),
        ]
        add_extruded_plate_y(bm_main, ep_poly, sign * 0.929, 0.008, mat_idx=0, bevel_width=0.0018)

        # Footplate inferior do endplate
        fp_poly = [
            (2.915, sign * 0.930),
            (2.865, sign * 0.948),
            (2.525, sign * 0.946),
            (2.510, sign * 0.930),
        ]
        if sign < 0:
            fp_poly = list(reversed(fp_poly))
        add_extruded_plate_z(bm_main, fp_poly, 0.088, 0.097, mat_idx=0, bevel_width=0.0015)

        # Diveplane / winglet externo
        wl_poly = [
            (2.805, sign * 0.931),
            (2.715, sign * 0.949),
            (2.565, sign * 0.947),
            (2.575, sign * 0.931),
        ]
        if sign < 0:
            wl_poly = list(reversed(wl_poly))
        add_extruded_plate_z(bm_main, wl_poly, 0.202, 0.214, mat_idx=1, bevel_width=0.0015)

    wing_mats = [mats["carbon"], mats["body"]]
    if not split_flap:
        obj = link_mesh_object("front_wing", bm_main, wing_mats, sharp_deg=32.0, parent=parent_main)
        return obj, None

    obj_main = link_mesh_object("aero_front_main", bm_main, wing_mats, sharp_deg=32.0, parent=parent_main)
    obj_flap = link_mesh_object("aero_front_flap", bm_flap, wing_mats, sharp_deg=32.0, origin=PIVOT_FRONT_FLAP)
    return obj_main, obj_flap


def build_rear_wing_parts(mats, split_flap=False, parent_main=None):
    """Asa traseira 2026: 3 perfis com flap central separado, endplates finos chanfrados, SEM beam wing."""
    bm_main = bmesh.new()
    bm_flap = bmesh.new() if split_flap else bm_main

    # Perfil 1: Mainplane inferior (fixo de endplate a endplate)
    y_rw_full = np.linspace(-0.490, 0.490, 25)
    add_wing_element(
        bm_main, y_rw_full,
        lambda y: -2.265,
        lambda y: 0.722 + 0.018 * ((abs(y) / 0.490) ** 2),
        lambda y: 0.202 - 0.018 * ((abs(y) / 0.490) ** 2),
        lambda y: 12.0,
        thickness=0.054, camber=-0.050, n_side=11, mat_idx=0,
    )

    # Perfis 2 e 3: Flap central separado (|Y| <= 0.482, folga nitida de 8 mm de cada endplate para girar livre!)
    y_rw_flap = np.linspace(-0.482, 0.482, 25)
    add_wing_element(
        bm_flap, y_rw_flap,
        lambda y: -2.410,
        lambda y: 0.798 + 0.010 * ((abs(y) / 0.490) ** 2),
        lambda y: 0.122,
        lambda y: 22.0,
        thickness=0.048, camber=-0.042, n_side=10, mat_idx=1,
    )
    add_wing_element(
        bm_flap, y_rw_flap,
        lambda y: -2.520,
        lambda y: 0.870,
        lambda y: 0.128,
        lambda y: 28.0,
        thickness=0.044, camber=-0.036, n_side=10, mat_idx=0,
    )

    # Separadores entre Perfil 2 e Perfil 3 (giram junto com o conjunto do flap central!)
    for sign in (1.0, -1.0):
        for sx_y in (0.19, 0.36):
            sep2 = [
                (-2.505, 0.836),
                (-2.552, 0.874),
                (-2.564, 0.867),
                (-2.517, 0.829),
            ]
            add_extruded_plate_y(bm_flap, sep2, sign * sx_y, 0.0035, mat_idx=0)

        # Pinos discretos de dobradica na linha do pivo (ligam endplate ao flap)
        add_tube(bm_main, [
            Vector((PIVOT_REAR_FLAP.x, sign * 0.491, PIVOT_REAR_FLAP.z)),
            Vector((PIVOT_REAR_FLAP.x, sign * 0.478, PIVOT_REAR_FLAP.z)),
        ], 0.005, 0.005, n_seg=8, mat_idx=0, up_hint=Vector((1, 0, 0)))

        # Endplate traseiro fino (5 mm) com bevel leve e recorte inferior alto (SEM beam wing)
        ep_poly = [
            (-2.240, 0.715),
            (-2.250, 0.848),
            (-2.288, 0.916),
            (-2.375, 0.936),
            (-2.530, 0.940),
            (-2.622, 0.936),
            (-2.640, 0.892),
            (-2.634, 0.805),
            (-2.580, 0.730),
            (-2.485, 0.674),
            (-2.390, 0.654),
            (-2.310, 0.668),
            (-2.265, 0.690),
        ]
        add_extruded_plate_y(bm_main, ep_poly, sign * 0.493, 0.005, mat_idx=0, bevel_width=0.0012)

    # Swan neck central refinado com bevel leve (fixo)
    swan_poly = [
        (-2.18, 0.320),
        (-2.25, 0.560),
        (-2.24, 0.735),
        (-2.31, 0.750),
        (-2.33, 0.724),
        (-2.29, 0.545),
        (-2.24, 0.312),
    ]
    add_extruded_plate_y(bm_main, swan_poly, 0.0, 0.011, mat_idx=0, bevel_width=0.002)

    # Pod do atuador ativo DRS/X-mode sobre o mainplane (estatico) + haste ate o flap
    add_box(bm_main, Vector((-2.435, 0.0, 0.790)), (0.092, 0.022, 0.028), mat_idx=0, bevel_width=0.003)

    wing_mats = [mats["carbon"], mats["body"]]
    if not split_flap:
        obj = link_mesh_object("rear_wing", bm_main, wing_mats, sharp_deg=30.0, parent=parent_main)
        return obj, None

    obj_main = link_mesh_object("aero_rear_main", bm_main, wing_mats, sharp_deg=30.0, parent=parent_main)
    obj_flap = link_mesh_object("aero_rear_flap", bm_flap, wing_mats, sharp_deg=30.0, origin=PIVOT_REAR_FLAP)
    return obj_main, obj_flap


# ---------------------------------------------------------------------------
# Suspensao + dutos e pincas de freio estaticos (nao giram com a roda)
# ---------------------------------------------------------------------------
def build_suspension_front(mats, parent=None):
    bm = bmesh.new()
    xf = X_FRONT_AXLE

    for sign in (1.0, -1.0):
        u_out = Vector((xf, sign * 0.68, 0.470))
        add_tube(bm, [Vector((xf + 0.16, sign * 0.232, 0.495)), u_out], 0.015, 0.008, n_seg=10, mat_idx=0)
        add_tube(bm, [Vector((xf - 0.24, sign * 0.262, 0.482)), u_out], 0.015, 0.008, n_seg=10, mat_idx=0)

        l_out = Vector((xf, sign * 0.68, 0.225))
        add_tube(bm, [Vector((xf + 0.14, sign * 0.220, 0.195)), l_out], 0.016, 0.009, n_seg=10, mat_idx=0)
        add_tube(bm, [Vector((xf - 0.26, sign * 0.248, 0.185)), l_out], 0.016, 0.009, n_seg=10, mat_idx=0)

        # Pushrod + barra de direcao
        add_tube(bm, [Vector((xf - 0.02, sign * 0.65, 0.240)), Vector((xf - 0.10, sign * 0.248, 0.525))],
                 0.011, 0.007, n_seg=10, mat_idx=0)
        add_tube(bm, [Vector((xf + 0.06, sign * 0.238, 0.340)), Vector((xf + 0.05, sign * 0.67, 0.345))],
                 0.010, 0.007, n_seg=10, mat_idx=0)

        # Upright + carenagem do duto de freio interno
        add_tube(bm, [Vector((xf, sign * 0.635, WHEEL_R)), Vector((xf, sign * 0.725, WHEEL_R))],
                 0.104, 0.104, n_seg=20, mat_idx=0, up_hint=Vector((1, 0, 0)))
        # Entrada de ar do duto de freio dianteiro (scoop interno)
        add_box(bm, Vector((xf + 0.065, sign * 0.642, WHEEL_R + 0.068)), (0.062, 0.036, 0.072),
                mat_idx=0, bevel_width=0.003)
        # Pinca de freio (caliper) discreta e menor, abracando o disco mais para dentro (posicao 7h)
        y_cal_f = WHEEL_CY_FRONT - TYRE_W_FRONT * 0.5 * 0.27
        add_box(bm, Vector((xf - 0.095, sign * y_cal_f, WHEEL_R - 0.095)), (0.056, 0.032, 0.040),
                mat_idx=1, rot_euler=Euler((0.0, math.radians(-42.0), 0.0)), bevel_width=0.004)

    return link_mesh_object("suspension_front", bm, [mats["susp"], mats["caliper"]], sharp_deg=40.0, parent=parent)


def build_suspension_rear(mats, parent=None):
    bm = bmesh.new()
    xr = X_REAR_AXLE

    for sign in (1.0, -1.0):
        u_out = Vector((xr, sign * 0.59, 0.458))
        add_tube(bm, [Vector((xr + 0.22, sign * 0.195, 0.422)), u_out], 0.015, 0.008, n_seg=10, mat_idx=0)
        add_tube(bm, [Vector((xr - 0.28, sign * 0.140, 0.388)), u_out], 0.015, 0.008, n_seg=10, mat_idx=0)

        l_out = Vector((xr, sign * 0.59, 0.225))
        add_tube(bm, [Vector((xr + 0.24, sign * 0.205, 0.188)), l_out], 0.016, 0.009, n_seg=10, mat_idx=0)
        add_tube(bm, [Vector((xr - 0.28, sign * 0.140, 0.198)), l_out], 0.016, 0.009, n_seg=10, mat_idx=0)

        # Pullrod + semi-eixo
        add_tube(bm, [Vector((xr + 0.02, sign * 0.56, 0.440)), Vector((xr + 0.12, sign * 0.198, 0.205))],
                 0.011, 0.007, n_seg=10, mat_idx=0)
        add_tube(bm, [Vector((xr, sign * 0.175, 0.310)), Vector((xr, sign * 0.62, WHEEL_R))],
                 0.018, 0.018, n_seg=10, mat_idx=0)

        # Upright + duto de freio traseiro
        add_tube(bm, [Vector((xr, sign * 0.545, WHEEL_R)), Vector((xr, sign * 0.635, WHEEL_R))],
                 0.110, 0.110, n_seg=20, mat_idx=0, up_hint=Vector((1, 0, 0)))
        add_box(bm, Vector((xr + 0.068, sign * 0.555, WHEEL_R + 0.072)), (0.058, 0.036, 0.068),
                mat_idx=0, bevel_width=0.003)
        # Pinca de freio traseira discreta e menor, abracando o disco mais para dentro (posicao 5h)
        y_cal_r = WHEEL_CY_REAR - TYRE_W_REAR * 0.5 * 0.27
        add_box(bm, Vector((xr + 0.095, sign * y_cal_r, WHEEL_R - 0.095)), (0.056, 0.034, 0.040),
                mat_idx=1, rot_euler=Euler((0.0, math.radians(42.0), 0.0)), bevel_width=0.004)

    return link_mesh_object("suspension_rear", bm, [mats["susp"], mats["caliper"]], sharp_deg=40.0, parent=parent)


# ---------------------------------------------------------------------------
# Rodas: grupo wheel_<id> com pivo no eixo + pneu e aro SEPARADOS
# ---------------------------------------------------------------------------
def build_wheel_group(name, cx, cy, width, is_left, mats):
    """Cria grupo wheel_<id> com pivo no centro do eixo (cx, cy, WHEEL_R) e filhos _tyre e _rim separados."""
    pivot = Vector((cx, cy, WHEEL_R))
    group = create_empty(name, location=pivot)
    n_seg = 56
    hw = width * 0.5
    sign_out = 1.0 if is_left else -1.0

    # 1) PNEU SEPARADO (wheel_<id>_tyre)
    bm_tyre = bmesh.new()
    tyre_profile = [
        (-hw * 0.89, RIM_R),
        (-hw * 0.94, RIM_R + 0.018),
        (-hw * 0.985, RIM_R + 0.052),
        (-hw * 1.000, WHEEL_R - 0.034),
        (-hw * 0.945, WHEEL_R - 0.008),
        (-hw * 0.76, WHEEL_R),
        (0.0, WHEEL_R),
        (hw * 0.76, WHEEL_R),
        (hw * 0.945, WHEEL_R - 0.008),
        (hw * 1.000, WHEEL_R - 0.034),
        (hw * 0.985, RIM_R + 0.052),
        (hw * 0.94, RIM_R + 0.018),
        (hw * 0.89, RIM_R),
    ]
    rings = []
    for yl, r in tyre_profile:
        ring = []
        for k in range(n_seg):
            ang = 2.0 * math.pi * k / n_seg
            ring.append(Vector((cx + r * math.cos(ang), cy + yl, WHEEL_R + r * math.sin(ang))))
        rings.append(ring)
    add_loft(bm_tyre, rings, cap_start=False, cap_end=False, mat_idx=0)
    tyre_obj = link_mesh_object(f"{name}_tyre", bm_tyre, [mats["tyre"]], sharp_deg=38.0,
                                origin=pivot, parent=group)

    # 2) ARO 18" SEPARADO (wheel_<id>_rim): barril concavo, 5 raios duplos Y robustos, centerlock escuro e disco
    bm_rim = bmesh.new()
    rim_profile = [
        (sign_out * hw * 0.89, RIM_R),
        (sign_out * hw * 0.905, RIM_R - 0.005),
        (sign_out * hw * 0.875, RIM_R - 0.014),
        (sign_out * hw * 0.78, RIM_R - 0.017),
        (sign_out * hw * 0.54, RIM_R - 0.022),
        (sign_out * hw * 0.16, RIM_R - 0.026),
        (-sign_out * hw * 0.85, RIM_R - 0.024),
        (-sign_out * hw * 0.89, RIM_R),
    ]
    rim_rings = []
    for yl, r in rim_profile:
        ring = []
        for k in range(n_seg):
            ang = 2.0 * math.pi * k / n_seg
            ring.append(Vector((cx + r * math.cos(ang), cy + yl, WHEEL_R + r * math.sin(ang))))
        rim_rings.append(ring)
    add_loft(bm_rim, rim_rings, cap_start=False, cap_end=False, mat_idx=0)

    # Cubo central compacto com rebaixo para centerlock
    hub_rings = [
        [Vector((cx + 0.056 * math.cos(2 * math.pi * k / 24), cy - sign_out * hw * 0.30,
                 WHEEL_R + 0.056 * math.sin(2 * math.pi * k / 24))) for k in range(24)],
        [Vector((cx + 0.048 * math.cos(2 * math.pi * k / 24), cy + sign_out * hw * 0.34,
                 WHEEL_R + 0.048 * math.sin(2 * math.pi * k / 24))) for k in range(24)],
        [Vector((cx + 0.036 * math.cos(2 * math.pi * k / 24), cy + sign_out * hw * 0.45,
                 WHEEL_R + 0.036 * math.sin(2 * math.pi * k / 24))) for k in range(24)],
    ]
    add_loft(bm_rim, hub_rings, cap_start=True, cap_end=True, mat_idx=0)

    # Anel fino na cor da faixa ao redor da base da porca centerlock (detalhe sutil)
    ring_n = 24
    cl_ring_prof = [
        (cy + sign_out * hw * 0.44, 0.0242),
        (cy + sign_out * hw * 0.44, 0.0278),
        (cy + sign_out * hw * 0.475, 0.0278),
        (cy + sign_out * hw * 0.475, 0.0242),
    ]
    cl_ring_loops = [
        [Vector((cx + r * math.cos(2 * math.pi * k / ring_n), yl,
                 WHEEL_R + r * math.sin(2 * math.pi * k / ring_n))) for k in range(ring_n)]
        for yl, r in cl_ring_prof
    ]
    add_loft(bm_rim, cl_ring_loops, cap_start=False, cap_end=False, mat_idx=3)

    # Porca centerlock menor em metal escuro (sextavado chanfrado, discreta)
    nut_rings = [
        [Vector((cx + 0.024 * math.cos(2 * math.pi * k / 6), cy + sign_out * hw * 0.45,
                 WHEEL_R + 0.024 * math.sin(2 * math.pi * k / 6))) for k in range(6)],
        [Vector((cx + 0.020 * math.cos(2 * math.pi * k / 6), cy + sign_out * hw * 0.55,
                 WHEEL_R + 0.020 * math.sin(2 * math.pi * k / 6))) for k in range(6)],
        [Vector((cx + 0.015 * math.cos(2 * math.pi * k / 6), cy + sign_out * hw * 0.575,
                 WHEEL_R + 0.015 * math.sin(2 * math.pi * k / 6))) for k in range(6)],
    ]
    add_loft(bm_rim, nut_rings, cap_start=True, cap_end=True, mat_idx=2)

    # Helper para viga de raio forjado (secao trapezoidal chanfrada com largura visivel e profundidade axial)
    def add_spoke_beam(pts_list, half_widths, depths, mat_idx=0):
        u_ax = Vector((0.0, sign_out, 0.0))
        d_xz = Vector((pts_list[-1].x - pts_list[0].x, 0.0, pts_list[-1].z - pts_list[0].z)).normalized()
        u_tan = Vector((-d_xz.z, 0.0, d_xz.x))
        beam_rings = []
        for p, hw_s, dep in zip(pts_list, half_widths, depths):
            hw_f = hw_s * 0.84
            hw_m = hw_s
            hw_b = hw_s * 0.88
            ch = dep * 0.18
            ring = [
                p - u_tan * hw_f,
                p + u_tan * hw_f,
                p + u_tan * hw_m - u_ax * ch,
                p + u_tan * hw_b - u_ax * dep,
                p - u_tan * hw_b - u_ax * dep,
                p - u_tan * hw_m - u_ax * ch,
            ]
            if sign_out < 0:
                ring = list(reversed(ring))
            beam_rings.append(ring)
        add_loft(bm_rim, beam_rings, cap_start=True, cap_end=True, mat_idx=mat_idx)

    # 5 raios duplos em Y (split 5-spoke forjado: tronco + 2 ramos retos com largura real)
    n_pairs = 5
    for s in range(n_pairs):
        base_ang = 2.0 * math.pi * s / n_pairs + math.pi / 10.0
        rad_dir = Vector((math.cos(base_ang), 0.0, math.sin(base_ang)))
        tan_dir = Vector((-rad_dir.z, 0.0, rad_dir.x))

        # Tronco (base do Y saindo do cubo ate a bifurcacao)
        p_stem0 = Vector((cx, cy + sign_out * hw * 0.43, WHEEL_R)) + rad_dir * 0.038
        p_stem1 = Vector((cx, cy + sign_out * hw * 0.52, WHEEL_R)) + rad_dir * 0.094
        add_spoke_beam([p_stem0, p_stem1], [0.020, 0.026], [0.024, 0.022], mat_idx=0)

        # 2 ramos retos saindo da bifurcacao ate a parede do barril do aro (concavidade esportiva)
        for side_s in (-1.0, 1.0):
            p_b0 = Vector((cx, cy + sign_out * hw * 0.50, WHEEL_R)) + rad_dir * 0.082 + tan_dir * (side_s * 0.012)
            ang_out = base_ang + side_s * 0.255
            r_end = RIM_R - 0.011
            p_b2 = Vector((cx + r_end * math.cos(ang_out), cy + sign_out * hw * 0.78,
                           WHEEL_R + r_end * math.sin(ang_out)))
            p_b1 = Vector((0.5 * (p_b0.x + p_b2.x), cy + sign_out * hw * 0.65, 0.5 * (p_b0.z + p_b2.z)))
            add_spoke_beam([p_b0, p_b1, p_b2], [0.0130, 0.0115, 0.0130], [0.022, 0.019, 0.018], mat_idx=0)

    # Disco de freio carbono-ceramico (gira junto com o aro, posicionado mais interno atras dos raios)
    r_disc_out = 0.162
    r_disc_in = 0.088
    y_d0 = cy - sign_out * hw * 0.34
    y_d1 = cy - sign_out * hw * 0.20
    disc_rings = [
        [Vector((cx + r_disc_in * math.cos(2 * math.pi * k / 28), y_d0,
                 WHEEL_R + r_disc_in * math.sin(2 * math.pi * k / 28))) for k in range(28)],
        [Vector((cx + r_disc_out * math.cos(2 * math.pi * k / 28), y_d0,
                 WHEEL_R + r_disc_out * math.sin(2 * math.pi * k / 28))) for k in range(28)],
        [Vector((cx + r_disc_out * math.cos(2 * math.pi * k / 28), y_d1,
                 WHEEL_R + r_disc_out * math.sin(2 * math.pi * k / 28))) for k in range(28)],
        [Vector((cx + r_disc_in * math.cos(2 * math.pi * k / 28), y_d1,
                 WHEEL_R + r_disc_in * math.sin(2 * math.pi * k / 28))) for k in range(28)],
    ]
    add_loft(bm_rim, disc_rings, cap_start=False, cap_end=False, mat_idx=1)

    rim_obj = link_mesh_object(f"{name}_rim", bm_rim,
                               [mats["rim"], mats["disc"], mats["centerlock"], mats["stripe_primary"]],
                               sharp_deg=34.0, origin=pivot, parent=group)
    return group, tyre_obj, rim_obj


# ---------------------------------------------------------------------------
# Faixa tricolor D4 B (cor primaria + branca, bico -> asa traseira, material separado!)
# ---------------------------------------------------------------------------
def build_livery_stripe(mats, parent=None, extend_to_rear_wing=True):
    """Faixa horizontal primaria e branca continua do bico a asa traseira em materiais proprios."""
    bm = bmesh.new()

    def add_ribbon(pts_xyzw, sign):
        # mat_idx 0 = stripe_primary (faixa superior parametrizada), 1 = stripe_secondary (branco, faixa inferior)
        for mat_idx, z_off, h_scale in ((0, 0.50, 0.56), (1, -0.48, 0.44)):
            rings = []
            for x, y_surf, zm, wz in pts_xyzw:
                z0 = zm + (z_off - 0.5 * h_scale) * wz
                z1 = zm + (z_off + 0.5 * h_scale) * wz
                yi = sign * max(0.0, y_surf - 0.012)
                yo = sign * (y_surf + 0.0028)
                ring = [
                    Vector((x, yi, z0)),
                    Vector((x, yo, z0)),
                    Vector((x, yo, z1)),
                    Vector((x, yi, z1)),
                ]
                if sign < 0:
                    ring = list(reversed(ring))
                rings.append(ring)
            add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=mat_idx)

    # Trecho 1: Bico -> lateral do cockpit
    nose_ctrl_pts = []
    for x, hw, zb, zt, pw in NOSE_STATIONS_CTRL:
        if x > 1.98:
            continue
        cz = 0.5 * (zb + zt)
        rz = 0.5 * (zt - zb)
        zm = cz + 0.52 * rz
        ca_pow = max(0.05, 1.0 - (0.52 ** max(2.0, pw)))
        y_surf = hw * (ca_pow ** (1.0 / max(2.0, pw)))
        nose_ctrl_pts.append((x, y_surf, zm, 0.032))
    nose_ctrl_pts.extend([
        (0.30, 0.320, 0.588, 0.032),
        (0.02, 0.330, 0.582, 0.032),
        (-0.22, 0.332, 0.598, 0.030),
        (-0.42, 0.328, 0.622, 0.022),
    ])
    nose_ribbon = catmull_rom_resample(nose_ctrl_pts, subdivisions=3)

    # Trecho 2: Ombro externo do sidepod ate o coke-bottle
    sp_samples = catmull_rom_resample(SIDEPOD_STATIONS_CTRL, subdivisions=3)
    sidepod_ribbon = []
    for x, yin, ysh, ylo, zbot, zund, zsh, zti in sp_samples:
        if x > 0.39 or x < -1.94:
            continue
        zm = zsh - 0.030
        t_front = min(1.0, max(0.30, (0.40 - x) / 0.14))
        t_back = min(1.0, max(0.35, (x + 1.96) / 0.28))
        wz = 0.040 * min(t_front, t_back)
        sidepod_ribbon.append((x, ysh * 0.996, zm, wz))

    for sign in (1.0, -1.0):
        add_ribbon(nose_ribbon, sign)
        add_ribbon(sidepod_ribbon, sign)

        # Trecho 3: Continuidade na lateral externa do endplate traseiro (contida dentro da borda chanfrada)
        if extend_to_rear_wing:
            rw_primary = [
                (-2.278, 0.858),
                (-2.616, 0.865),
                (-2.616, 0.842),
                (-2.274, 0.835),
            ]
            rw_white = [
                (-2.274, 0.835),
                (-2.616, 0.842),
                (-2.612, 0.824),
                (-2.270, 0.817),
            ]
            y_ep_out = sign * 0.4962
            add_extruded_plate_y(bm, rw_primary, y_ep_out, 0.0022, mat_idx=0)
            add_extruded_plate_y(bm, rw_white, y_ep_out, 0.0022, mat_idx=1)

    # Faixa transversal no topo do bico (entre as rodas dianteiras)
    def nose_top_arc(x, y_scale=0.84, dz=0.0025):
        row = interp_ctrl(NOSE_STATIONS_CTRL, x)
        _, hw, zb, zt, pw = row
        cz, rz = 0.5 * (zb + zt), 0.5 * (zt - zb)
        ring_top, ring_bot = [], []
        for k in range(11):
            u = -1.0 + 2.0 * k / 10.0
            sy = u * y_scale
            sz = max(0.0, 1.0 - abs(sy) ** pw) ** (1.0 / pw)
            sz = min(sz, 1.0 - 0.12 * (1.0 - abs(sy)))
            y = sy * hw
            z = cz + sz * rz
            ring_top.append(Vector((x, y, z + dz)))
            ring_bot.append(Vector((x, y, z - 0.006)))
        return ring_top + list(reversed(ring_bot))

    for mat_idx, xa, xb in ((0, 1.99, 1.915), (1, 1.915, 1.860)):
        ra = nose_top_arc(xa)
        rb = nose_top_arc(xb)
        add_loft(bm, [ra, rb], cap_start=True, cap_end=True, mat_idx=mat_idx)

    return link_mesh_object("livery_stripe", bm, [mats["stripe_primary"], mats["stripe_secondary"]],
                            sharp_deg=35.0, parent=parent)


# ---------------------------------------------------------------------------
# Decals conformados (Fase C): numero do carro, 'DRF Data' e 'REC/PE' sem distorcao UV
# ---------------------------------------------------------------------------
def add_uv_grid_patch(bm, grid_pts, uv_rect, flip_u=False, flip_v=False, mat_idx=0):
    """Cria uma superficie suave (M x N) com UV exato em uv_rect=(u0, v0, u1, v1)."""
    u0, v0, u1, v1 = uv_rect
    n_rows = len(grid_pts)
    n_cols = len(grid_pts[0])
    uv_layer = bm.loops.layers.uv.verify()

    verts = [[bm.verts.new(p) for p in row] for row in grid_pts]
    for r in range(n_rows - 1):
        for c in range(n_cols - 1):
            v00 = verts[r][c]
            v10 = verts[r][c + 1]
            v11 = verts[r + 1][c + 1]
            v01 = verts[r + 1][c]
            try:
                f = bm.faces.new((v00, v10, v11, v01))
                f.material_index = mat_idx
            except ValueError:
                continue
            coords = [
                (c / (n_cols - 1), r / (n_rows - 1)),
                ((c + 1) / (n_cols - 1), r / (n_rows - 1)),
                ((c + 1) / (n_cols - 1), (r + 1) / (n_rows - 1)),
                (c / (n_cols - 1), (r + 1) / (n_rows - 1)),
            ]
            for loop, (su, sv) in zip(f.loops, coords):
                if flip_u:
                    su = 1.0 - su
                if flip_v:
                    sv = 1.0 - sv
                loop[uv_layer].uv = (u0 + su * (u1 - u0), v0 + sv * (v1 - v0))


def build_decals_body(mats, parent=None):
    """Decals no chassi: numero no bico e cobertura do motor, 'DRF Data' nos sidepods, 'REC/PE' no bico e endplates."""
    bm = bmesh.new()
    bm.loops.layers.uv.verify()

    # Celulas do atlas 1024x512 (coordenadas UV Blender: v=0 embaixo, v=1 em cima)
    UV_NUM = (0.02, 0.52, 0.46, 0.98)
    # Recorte horizontal centrado no numero (u=0.24) p/ o topo do bico, mantendo proporcao fiel a Barlow Condensed
    UV_NUM_NOSE = (0.12, 0.52, 0.36, 0.98)
    UV_RECPE_RECT = (0.50, 0.52, 0.98, 0.98)
    UV_DRFDATA_RECT = (0.02, 0.02, 0.98, 0.48)

    nose_dense = catmull_rom_resample(NOSE_STATIONS_CTRL, subdivisions=3)
    sp_dense = catmull_rom_resample(SIDEPOD_STATIONS_CTRL, subdivisions=3)
    cov_dense = catmull_rom_resample(COVER_STATIONS_CTRL, subdivisions=3)

    # 1) Numero do carro no topo do bico (X in [1.43, 1.73], aspecto fisico casado com UV_NUM_NOSE)
    xs_nose_num = np.linspace(1.73, 1.43, 11)
    us_nose_num = np.linspace(-0.58, 0.58, 11)
    grid_nose_num = []
    for x in xs_nose_num:
        _, hw, zb, zt, pw = interp_ctrl(nose_dense, x)
        pw_eff = max(2.0, pw)
        cz, rz = 0.5 * (zb + zt), 0.5 * (zt - zb)
        row_pts = []
        for sy in us_nose_num:
            ca_abs = abs(sy) ** (pw_eff * 0.5)
            sz = max(0.0, 1.0 - abs(sy) ** pw_eff) ** (1.0 / pw_eff)
            sz = min(sz, 1.0 - 0.12 * (1.0 - ca_abs))
            row_pts.append(Vector((x, sy * hw, cz + sz * rz + 0.0040)))
        grid_nose_num.append(row_pts)
    add_uv_grid_patch(bm, grid_nose_num, UV_NUM_NOSE, flip_u=False, flip_v=False, mat_idx=0)

    # 2) Numero do carro nas duas laterais externas da cobertura do motor (conformado a casca, sem enterrar!)
    for sign in (1.0, -1.0):
        x_start, x_end = (-0.82, -1.32) if sign > 0 else (-1.32, -0.82)
        xs = np.linspace(x_start, x_end, 9)
        angs = np.linspace(0.05, 0.88, 7)  # arco lateral-superior na secao da cobertura do motor
        grid_cov = []
        for ang in angs:
            ca = math.cos(ang)
            sa = math.sin(ang)
            t_h = 0.5 * (sa + 1.0)
            sy_base = abs(ca) ** 0.78
            sz_base = math.copysign(abs(sa) ** 0.86, sa)
            row_pts = []
            for x in xs:
                _, wb, wt, zb, zt = interp_ctrl(cov_dense, x)
                w = wb * (1.0 - t_h) + wt * t_h
                y = sign * (sy_base * w + 0.0055)
                z = 0.5 * (zb + zt) + sz_base * 0.5 * (zt - zb) + 0.0030 * sa
                row_pts.append(Vector((x, y, z)))
            grid_cov.append(row_pts)
        add_uv_grid_patch(bm, grid_cov, UV_NUM, flip_u=False, flip_v=False, mat_idx=0)

    # 3) 'DRF Data' nas duas laterais externas dos sidepods (usando malha densa + proporcao fiel!)
    for sign in (1.0, -1.0):
        x_start, x_end = (0.04, -0.64) if sign > 0 else (-0.64, 0.04)
        xs = np.linspace(x_start, x_end, 13)
        ts = np.linspace(0.0, 1.0, 6)
        grid_sp = []
        for t in ts:
            row_pts = []
            for x in xs:
                _, _, ysh, _, _, zund, zsh, _ = interp_ctrl(sp_dense, x)
                z_lip = zund + 0.24 * (zsh - zund)
                z0 = z_lip + 0.018
                z1 = zsh - 0.060
                z = z0 + t * (z1 - z0)
                row_pts.append(Vector((x, sign * (ysh + 0.0065), z)))
            grid_sp.append(row_pts)
        add_uv_grid_patch(bm, grid_sp, UV_DRFDATA_RECT, flip_u=False, flip_v=False, mat_idx=0)

    # 4) 'REC/PE' nas duas laterais do bico/monocoque (proporcao fiel a Barlow Condensed)
    for sign in (1.0, -1.0):
        x_start, x_end = (1.28, 0.84) if sign > 0 else (0.84, 1.28)
        xs = np.linspace(x_start, x_end, 9)
        ts = np.linspace(0.0, 1.0, 6)
        grid_rec = []
        for t in ts:
            row_pts = []
            for x in xs:
                _, hw, zb, zt, pw = interp_ctrl(nose_dense, x)
                cz, rz = 0.5 * (zb + zt), 0.5 * (zt - zb)
                s_z = -0.02 + t * 0.40
                ca_pow = max(0.05, 1.0 - (abs(s_z) ** max(2.0, pw)))
                y_surf = hw * (ca_pow ** (1.0 / max(2.0, pw)))
                row_pts.append(Vector((x, sign * (y_surf + 0.0055), cz + s_z * rz)))
            grid_rec.append(row_pts)
        add_uv_grid_patch(bm, grid_rec, UV_RECPE_RECT, flip_u=False, flip_v=False, mat_idx=0)

    # 5) 'REC/PE' na face externa dos endplates da asa traseira (abaixo da faixa tricolor)
    for sign in (1.0, -1.0):
        x_start, x_end = (-2.30, -2.58) if sign > 0 else (-2.58, -2.30)
        y_ep = sign * 0.4982
        xs = np.linspace(x_start, x_end, 5)
        zs = np.linspace(0.706, 0.804, 4)
        grid_ep = [[Vector((x, y_ep, z)) for x in xs] for z in zs]
        add_uv_grid_patch(bm, grid_ep, UV_RECPE_RECT, flip_u=False, flip_v=False, mat_idx=0)

    return link_mesh_object("livery_decals_body", bm, [mats["decals"]], sharp_deg=None, smooth=True,
                            parent=parent, keep_uv=True)


def build_decals_rear_flap(mats, parent=None):
    """Decal 'DRF Data' na face traseira do flap superior da asa traseira (gira com aero_rear_flap!)."""
    bm = bmesh.new()
    bm.loops.layers.uv.verify()
    UV_DRFDATA_RECT = (0.02, 0.02, 0.98, 0.48)

    # Olhando de tras (-X para +X): esquerda = +Y, direita = -Y
    ys = np.linspace(0.42, -0.42, 9)
    # Acompanha a face traseira/superior do Perfil 3 (x_le = -2.520, z_le = 0.870, chord = 0.128, aoa = 28 deg)
    aoa = math.radians(28.0)
    ca, sa = math.cos(aoa), math.sin(aoa)
    us = np.linspace(0.14, 0.90, 5)  # ao longo da corda (r=0 mais baixo/frente -> r=max mais alto/tras)
    grid = []
    for u_frac in us:
        u = u_frac * 0.128
        w = -0.008  # levemente atras/fora da superficie traseira/inferior do flap 3
        dx = -u * ca - w * sa
        dz = u * sa + w * ca
        x = -2.520 + dx - 0.0035 * sa
        z = 0.870 + dz - 0.0035 * ca
        grid.append([Vector((x, y, z)) for y in ys])
    add_uv_grid_patch(bm, grid, UV_DRFDATA_RECT, flip_u=False, flip_v=False, mat_idx=0)

    return link_mesh_object("livery_decals_rear_flap", bm, [mats["decals"]], sharp_deg=None, smooth=True,
                            origin=PIVOT_REAR_FLAP, parent=parent, keep_uv=True)


# ---------------------------------------------------------------------------
# Montagem completa do carro (Fases A, B e C)
# ---------------------------------------------------------------------------
def build_show_car(mats, split_groups=True, with_decals=False):
    """Monta todas as pecas com hierarquia limpa de grupos nomeados para animacao."""
    if split_groups:
        body_root = create_empty("body", location=(0.0, 0.0, 0.0))
    else:
        body_root = None

    nose = build_nose(mats, parent=body_root)
    monocoque = build_monocoque(mats, parent=body_root)
    engine_cover = build_engine_cover(mats, parent=body_root)
    sidepods = build_sidepods(mats, parent=body_root)
    floor = build_floor(mats, parent=body_root)
    susp_f = build_suspension_front(mats, parent=body_root)
    susp_r = build_suspension_rear(mats, parent=body_root)
    fw_main, fw_flap = build_front_wing_parts(mats, split_flap=split_groups, parent_main=body_root)
    rw_main, rw_flap = build_rear_wing_parts(mats, split_flap=split_groups, parent_main=body_root)
    stripe = build_livery_stripe(mats, parent=body_root, extend_to_rear_wing=True)

    halo = build_halo(mats, parent=None)

    w_fl, w_fl_t, w_fl_r = build_wheel_group("wheel_fl", X_FRONT_AXLE, WHEEL_CY_FRONT, TYRE_W_FRONT, True, mats)
    w_fr, w_fr_t, w_fr_r = build_wheel_group("wheel_fr", X_FRONT_AXLE, -WHEEL_CY_FRONT, TYRE_W_FRONT, False, mats)
    w_rl, w_rl_t, w_rl_r = build_wheel_group("wheel_rl", X_REAR_AXLE, WHEEL_CY_REAR, TYRE_W_REAR, True, mats)
    w_rr, w_rr_t, w_rr_r = build_wheel_group("wheel_rr", X_REAR_AXLE, -WHEEL_CY_REAR, TYRE_W_REAR, False, mats)

    all_objs = [
        nose, monocoque, engine_cover, sidepods, floor, susp_f, susp_r,
        fw_main, rw_main, stripe, halo,
        w_fl, w_fl_t, w_fl_r,
        w_fr, w_fr_t, w_fr_r,
        w_rl, w_rl_t, w_rl_r,
        w_rr, w_rr_t, w_rr_r,
    ]
    if body_root is not None:
        all_objs.insert(0, body_root)
    if fw_flap is not None:
        all_objs.append(fw_flap)
    if rw_flap is not None:
        all_objs.append(rw_flap)

    if with_decals and "decals" in mats:
        dec_body = build_decals_body(mats, parent=body_root)
        all_objs.append(dec_body)
        if rw_flap is not None:
            dec_rw = build_decals_rear_flap(mats, parent=rw_flap)
            all_objs.append(dec_rw)

    refs = {
        "body": body_root,
        "halo": halo,
        "aero_front_flap": fw_flap,
        "aero_rear_flap": rw_flap,
        "wheels": [w_fl, w_fr, w_rl, w_rr],
        "all": all_objs,
    }
    return refs


# ---------------------------------------------------------------------------
# Fase D: Versao leve (3.000 - 5.000 tris, asas como planos simples, sem flaps)
# ---------------------------------------------------------------------------
def build_leve_car(mats):
    """Deriva a versao leve do show car (3-5k tris, asas como planos simples, faixa trocavel, estatica)."""
    # 1) Carroceria decimada a partir das curvas-mestre do show car (mesmas medidas exatas)
    bm_body = bmesh.new()

    # Bico (estacoes reduzidas, n_pts=12)
    nose_st = NOSE_STATIONS_CTRL[::1]
    nose_rings = [
        superellipse_ring(x, 0.0, 0.5 * (zb + zt), hw, 0.5 * (zt - zb), power=max(2.0, pw), n_pts=12,
                          top_flat=0.12, bottom_flat=0.16)
        for x, hw, zb, zt, pw in nose_st
    ]
    add_loft(bm_body, nose_rings, cap_start=True, cap_end=True, mat_idx=0)

    # Monocoque simplificado (volume fechado com rebaixo de cockpit)
    mono_ctrl = [
        (0.58, 0.316, 0.076, 0.644),
        (0.20, 0.332, 0.048, 0.624),
        (-0.20, 0.338, 0.048, 0.642),
        (-0.46, 0.334, 0.052, 0.702),
    ]
    mono_rings = [
        superellipse_ring(x, 0.0, 0.5 * (zb + zt), hw, 0.5 * (zt - zb), power=3.4, n_pts=12, bottom_flat=0.18)
        for x, hw, zb, zt in mono_ctrl
    ]
    add_loft(bm_body, mono_rings, cap_start=True, cap_end=True, mat_idx=0)

    # Abertura escura do cockpit (plano escuro embutido rente ao contorno superior)
    cockpit_cap = [
        (0.40, 0.13), (0.04, 0.20), (-0.26, 0.16), (-0.26, -0.16), (0.04, -0.20), (0.40, -0.13),
    ]
    add_extruded_plate_z(bm_body, cockpit_cap, 0.59, 0.632, mat_idx=1)

    # Cobertura do motor + shark fin + camera T simples (topo exato em Z = 0.990 m)
    cov_rings = []
    for x, wb, wt, zb, zt in COVER_STATIONS_CTRL:
        ring = []
        for i in range(12):
            ang = 2.0 * math.pi * i / 12
            ca, sa = math.cos(ang), math.sin(ang)
            t_h = 0.5 * (sa + 1.0)
            w = wb * (1.0 - t_h) + wt * t_h
            sy = math.copysign(abs(ca) ** 0.78, ca)
            sz = math.copysign(abs(sa) ** 0.86, sa)
            ring.append(Vector((x, sy * w, 0.5 * (zb + zt) + sz * 0.5 * (zt - zb))))
        cov_rings.append(ring)
    add_loft(bm_body, cov_rings, cap_start=True, cap_end=True, mat_idx=0)

    # Shark fin simples + camera T simples fechando Z = 0.990 m
    fin_poly = [(-0.46, 0.950), (-1.12, 0.902), (-1.74, 0.785), (-1.92, 0.560), (-0.66, 0.858)]
    add_extruded_plate_y(bm_body, fin_poly, 0.0, 0.013, mat_idx=0)
    add_box(bm_body, Vector((-0.42, 0.0, 0.964)), (0.060, 0.024, 0.026), mat_idx=1)
    add_box(bm_body, Vector((-0.42, 0.0, 0.981)), (0.064, 0.240, 0.018), mat_idx=1)

    # Sidepods com undercut simplificado (espelhados)
    bm_sp = bmesh.new()
    sp_rings = []
    for x, yin, ysh, ylo, zbot, zund, zsh, zti in SIDEPOD_STATIONS_CTRL:
        z_lip = zund + 0.24 * (zsh - zund)
        sp_rings.append([
            Vector((x, yin, zbot)),
            Vector((x, ylo, zbot + 0.010)),
            Vector((x, ylo * 0.95 + ysh * 0.05, zund)),
            Vector((x, ysh, z_lip + 0.010)),
            Vector((x, ysh, zsh - 0.010)),
            Vector((x, ysh * 0.65 + yin * 0.35, zsh + 0.014)),
            Vector((x, yin, zti)),
        ])
    add_loft(bm_sp, sp_rings, cap_start=True, cap_end=True, mat_idx=0)
    mirror_bmesh_y(bm_sp)
    # Mesclar sidepods em bm_body
    me_tmp = bpy.data.meshes.new("_tmp_sp")
    bm_sp.to_mesh(me_tmp)
    bm_sp.free()
    bm_body.from_mesh(me_tmp)
    bpy.data.meshes.remove(me_tmp)

    # Assoalho simplificado com a MESMA silhueta em planta do show car (FLOOR_STATIONS_CTRL, mat_idx=1 carbono escuro)
    fl_rings = [
        [
            Vector((x, -hw, zb + 0.006)),
            Vector((x, 0.0, zb)),
            Vector((x, hw, zb + 0.006)),
            Vector((x, hw, zt)),
            Vector((x, 0.0, zt + 0.008)),
            Vector((x, -hw, zt)),
        ]
        for x, hw, zb, zt in FLOOR_STATIONS_CTRL
    ]
    add_loft(bm_body, fl_rings, cap_start=True, cap_end=True, mat_idx=1)

    # Borda externa contida na largura do show car + paredes laterais simples do difusor (carbono escuro)
    for sign in (1.0, -1.0):
        edge_leve = [
            (0.46, 0.068),
            (0.42, 0.104),
            (-0.78, 0.110),
            (-1.16, 0.096),
            (-1.16, 0.066),
        ]
        add_extruded_plate_y(bm_body, edge_leve, sign * 0.822, 0.010, mat_idx=1)

        diff_wall_leve = [
            (-1.35, 0.068),
            (-2.26, 0.072),
            (-2.26, 0.250),
            (-1.35, 0.105),
        ]
        add_extruded_plate_y(bm_body, diff_wall_leve, sign * 0.495, 0.012, mat_idx=1)

    # Halo simplificado (tubo 6 lados, mat_idx=1)
    arc_pts = []
    for i in range(13):
        s = -1.0 + 2.0 * i / 12.0
        a = abs(s)
        x = 0.34 - 0.69 * (a ** 1.55)
        y = math.copysign(0.308 * math.sin(a * math.pi * 0.68), s)
        if a > 0.72:
            t_back = (a - 0.72) / 0.28
            y = math.copysign(0.308 * math.sin(0.72 * math.pi * 0.68) * (1.0 - t_back) + 0.260 * t_back, s)
        z = 0.818 + 0.012 * math.sin(a / 0.55 * math.pi * 0.5) if a < 0.55 else 0.830 - 0.178 * (((a - 0.55) / 0.45) ** 1.65)
        arc_pts.append(Vector((x, y, z)))
    add_tube(bm_body, arc_pts, 0.023, 0.028, n_seg=6, cap=True, mat_idx=1)
    add_tube(bm_body, [Vector((0.575, 0.0, 0.606)), Vector((0.352, 0.0, 0.812))],
             0.020, 0.032, n_seg=6, cap=True, mat_idx=1, up_hint=Vector((0, 1, 0)))

    # 2) ASAS COMO PLANOS SIMPLES (sem multi-elementos nem flaps animados!)
    # Asa dianteira: 1 placa curva principal (X=+2.960 a ~+2.52) + 2 endplates simples
    y_fw = np.linspace(-0.926, 0.926, 9)
    fw_rings = []
    for y in y_fw:
        x_le = _fw_main_x_le(y)
        z_le = _fw_main_z_le(y)
        fw_rings.append([
            Vector((x_le, y, z_le)),
            Vector((x_le - 0.40, y, z_le + 0.11)),
            Vector((x_le - 0.40, y, z_le + 0.135)),
            Vector((x_le, y, z_le + 0.022)),
        ])
    add_loft(bm_body, fw_rings, cap_start=True, cap_end=True, mat_idx=1)
    for sign in (1.0, -1.0):
        ep_f = [(2.926, 0.092), (2.860, 0.242), (2.655, 0.294), (2.510, 0.280), (2.510, 0.120)]
        add_extruded_plate_y(bm_body, ep_f, sign * 0.929, 0.008, mat_idx=1)

    # Asa traseira: 1 placa simples inclinada (X=-2.265 a -2.635) + 2 endplates simples + swan neck simples
    rw_rings = []
    for y in (-0.490, 0.0, 0.490):
        rw_rings.append([
            Vector((-2.265, y, 0.722)),
            Vector((-2.635, y, 0.920)),
            Vector((-2.635, y, 0.936)),
            Vector((-2.265, y, 0.742)),
        ])
    add_loft(bm_body, rw_rings, cap_start=True, cap_end=True, mat_idx=1)
    for sign in (1.0, -1.0):
        ep_r = [(-2.240, 0.715), (-2.288, 0.916), (-2.622, 0.936), (-2.640, 0.892), (-2.580, 0.730), (-2.390, 0.654)]
        add_extruded_plate_y(bm_body, ep_r, sign * 0.493, 0.006, mat_idx=1)
    swan_l = [(-2.18, 0.320), (-2.24, 0.735), (-2.32, 0.735), (-2.24, 0.312)]
    add_extruded_plate_y(bm_body, swan_l, 0.0, 0.011, mat_idx=1)

    # Suspensao simplificada (bracos de 4 lados, mat_idx=1)
    for sign in (1.0, -1.0):
        add_tube(bm_body, [Vector((X_FRONT_AXLE + 0.14, sign * 0.23, 0.49)), Vector((X_FRONT_AXLE, sign * 0.68, 0.47))], 0.012, 0.008, n_seg=4, mat_idx=1)
        add_tube(bm_body, [Vector((X_FRONT_AXLE - 0.24, sign * 0.26, 0.48)), Vector((X_FRONT_AXLE, sign * 0.68, 0.47))], 0.012, 0.008, n_seg=4, mat_idx=1)
        add_tube(bm_body, [Vector((X_FRONT_AXLE + 0.12, sign * 0.22, 0.19)), Vector((X_FRONT_AXLE, sign * 0.68, 0.22))], 0.013, 0.008, n_seg=4, mat_idx=1)
        add_tube(bm_body, [Vector((X_FRONT_AXLE - 0.24, sign * 0.25, 0.19)), Vector((X_FRONT_AXLE, sign * 0.68, 0.22))], 0.013, 0.008, n_seg=4, mat_idx=1)
        add_tube(bm_body, [Vector((X_REAR_AXLE + 0.20, sign * 0.19, 0.42)), Vector((X_REAR_AXLE, sign * 0.59, 0.46))], 0.012, 0.008, n_seg=4, mat_idx=1)
        add_tube(bm_body, [Vector((X_REAR_AXLE - 0.26, sign * 0.14, 0.39)), Vector((X_REAR_AXLE, sign * 0.59, 0.46))], 0.012, 0.008, n_seg=4, mat_idx=1)
        add_tube(bm_body, [Vector((X_REAR_AXLE + 0.22, sign * 0.20, 0.19)), Vector((X_REAR_AXLE, sign * 0.59, 0.22))], 0.013, 0.008, n_seg=4, mat_idx=1)
        add_tube(bm_body, [Vector((X_REAR_AXLE - 0.26, sign * 0.14, 0.20)), Vector((X_REAR_AXLE, sign * 0.59, 0.22))], 0.013, 0.008, n_seg=4, mat_idx=1)

    # 3) 4 RODAS SIMPLIFICADAS (mesmo diametro 0.710 m e larguras 0.280 / 0.375 m! mat_idx 4=tyre, 5=rim)
    n_w = 24
    for cx, cy, w, is_left in (
        (X_FRONT_AXLE, WHEEL_CY_FRONT, TYRE_W_FRONT, True),
        (X_FRONT_AXLE, -WHEEL_CY_FRONT, TYRE_W_FRONT, False),
        (X_REAR_AXLE, WHEEL_CY_REAR, TYRE_W_REAR, True),
        (X_REAR_AXLE, -WHEEL_CY_REAR, TYRE_W_REAR, False),
    ):
        hw = w * 0.5
        t_prof = [(-hw * 0.90, RIM_R), (-hw, WHEEL_R - 0.025), (-hw * 0.78, WHEEL_R),
                  (hw * 0.78, WHEEL_R), (hw, WHEEL_R - 0.025), (hw * 0.90, RIM_R)]
        t_rings = [
            [Vector((cx + r * math.cos(2 * math.pi * k / n_w), cy + yl, WHEEL_R + r * math.sin(2 * math.pi * k / n_w)))
             for k in range(n_w)]
            for yl, r in t_prof
        ]
        add_loft(bm_body, t_rings, cap_start=False, cap_end=False, mat_idx=4)
        # Aro concavo simples (profundidade limpa a distancia, sem raios individuais)
        sign_out = 1.0 if is_left else -1.0
        r_prof = [
            (-sign_out * hw * 0.85, RIM_R),
            (sign_out * hw * 0.88, RIM_R),
            (sign_out * hw * 0.84, RIM_R - 0.018),
            (sign_out * hw * 0.30, RIM_R - 0.025),
        ]
        r_rings = [
            [Vector((cx + r * math.cos(2 * math.pi * k / n_w), cy + yl, WHEEL_R + r * math.sin(2 * math.pi * k / n_w)))
             for k in range(n_w)]
            for yl, r in r_prof
        ]
        add_loft(bm_body, r_rings, cap_start=True, cap_end=True, mat_idx=5)

    # 4) FAIXA HORIZONTAL TROCAVEL (mat_idx 2=stripe_primary, 3=stripe_secondary)
    # Faixa simplificada aderida ao bico, sidepods e endplate traseiro
    for sign in (1.0, -1.0):
        # Bico -> cockpit
        nb_pts = []
        for x, hw, zb, zt, pw in NOSE_STATIONS_CTRL:
            if x > 1.98:
                continue
            cz, rz = 0.5 * (zb + zt), 0.5 * (zt - zb)
            ca_pow = max(0.05, 1.0 - (0.52 ** max(2.0, pw)))
            nb_pts.append((x, hw * (ca_pow ** (1.0 / max(2.0, pw))), cz + 0.52 * rz, 0.032))
        nb_pts.append((-0.38, 0.330, 0.612, 0.026))
        # Sidepod
        sb_pts = [
            (x, ysh * 0.996, zsh - 0.030, 0.040)
            for x, _, ysh, _, _, _, zsh, _ in SIDEPOD_STATIONS_CTRL
            if -1.94 <= x <= 0.39
        ]
        for pts in (nb_pts, sb_pts):
            for mat_idx, z_off, h_scale in ((2, 0.50, 0.56), (3, -0.48, 0.44)):
                rings = []
                for x, ys, zm, wz in pts:
                    z0 = zm + (z_off - 0.5 * h_scale) * wz
                    z1 = zm + (z_off + 0.5 * h_scale) * wz
                    yi = sign * max(0.0, ys - 0.010)
                    yo = sign * (ys + 0.004)
                    ring = [Vector((x, yi, z0)), Vector((x, yo, z0)), Vector((x, yo, z1)), Vector((x, yi, z1))]
                    if sign < 0:
                        ring = list(reversed(ring))
                    rings.append(ring)
                add_loft(bm_body, rings, cap_start=True, cap_end=True, mat_idx=mat_idx)

        # Faixa no endplate traseiro
        add_extruded_plate_y(bm_body, [(-2.27, 0.858), (-2.625, 0.866), (-2.625, 0.842), (-2.266, 0.834)],
                             sign * 0.497, 0.002, mat_idx=2)
        add_extruded_plate_y(bm_body, [(-2.266, 0.834), (-2.625, 0.842), (-2.622, 0.824), (-2.262, 0.816)],
                             sign * 0.497, 0.002, mat_idx=3)

    # Faixa transversal curva no topo do bico (aderida ao perfil supereliptico sem orelhinhas)
    def leve_nose_arc(x, y_scale=0.82, dz=0.003):
        _, hw, zb, zt, pw = interp_ctrl(NOSE_STATIONS_CTRL, x)
        cz, rz = 0.5 * (zb + zt), 0.5 * (zt - zb)
        top, bot = [], []
        for k in range(7):
            sy = (-1.0 + 2.0 * k / 6.0) * y_scale
            sz = max(0.0, 1.0 - abs(sy) ** pw) ** (1.0 / pw)
            sz = min(sz, 1.0 - 0.12 * (1.0 - abs(sy)))
            top.append(Vector((x, sy * hw, cz + sz * rz + dz)))
            bot.append(Vector((x, sy * hw, cz + sz * rz - 0.008)))
        return top + list(reversed(bot))

    for mat_idx, xa, xb in ((2, 1.99, 1.915), (3, 1.915, 1.860)):
        add_loft(bm_body, [leve_nose_arc(xa), leve_nose_arc(xb)], cap_start=True, cap_end=True, mat_idx=mat_idx)

    obj = link_mesh_object(
        "drf01_leve",
        bm_body,
        [mats["body"], mats["carbon"], mats["stripe_primary"], mats["stripe_secondary"], mats["tyre"], mats["rim"]],
        sharp_deg=38.0,
    )

    # Verificar contagem e aplicar decimate controlado se passar de 4.600 tris (sempre ficando em [3000, 5000])
    obj.data.calc_loop_triangles()
    tris = len(obj.data.loop_triangles)
    if tris > 4600:
        ratio = 4100.0 / tris
        mod = obj.modifiers.new("decimate_leve", "DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = max(0.35, min(0.95, ratio))
        mod.use_collapse_triangulate = False
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)

    return obj


# ---------------------------------------------------------------------------
# Exportacao GLB + inspecao de nodes glTF + metricas
# ---------------------------------------------------------------------------
def export_glb(objs, output_path):
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(
        filepath=output_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    digest = hashlib.sha256()
    with open(output_path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return {
        "path": os.path.abspath(output_path),
        "bytes": os.path.getsize(output_path),
        "sha256": digest.hexdigest(),
    }


def inspect_glb_header(glb_path):
    """Le o chunk JSON do arquivo GLB para comprovar nomes de nodes, pivos (translations), materiais e imagens."""
    with open(glb_path, "rb") as fh:
        magic, version, length = struct.unpack("<4sII", fh.read(12))
        if magic != b"glTF":
            raise ValueError(f"Arquivo nao e GLB valido: {glb_path}")
        chunk_len, chunk_type = struct.unpack("<I4s", fh.read(8))
        if chunk_type != b"JSON":
            raise ValueError("Primeiro chunk do GLB nao e JSON")
        doc = json.loads(fh.read(chunk_len).decode("utf-8"))

    nodes = []
    for idx, n in enumerate(doc.get("nodes", [])):
        entry = {"index": idx, "name": n.get("name", "")}
        if "translation" in n:
            entry["translation_yup"] = [round(v, 5) for v in n["translation"]]
        if "children" in n:
            entry["children"] = [doc["nodes"][c].get("name", "") for c in n["children"]]
        if "mesh" in n:
            entry["mesh_index"] = n["mesh"]
        nodes.append(entry)

    materials = [m.get("name", "") for m in doc.get("materials", [])]
    images = [{"name": im.get("name", ""), "mimeType": im.get("mimeType", "")} for im in doc.get("images", [])]
    return {"nodes": nodes, "materials": materials, "images": images}


def mesh_bounds(mesh_objs):
    bpy.context.view_layer.update()
    low = Vector((float("inf"),) * 3)
    high = Vector((float("-inf"),) * 3)
    for obj in mesh_objs:
        if obj.type != "MESH":
            continue
        for v in obj.data.vertices:
            p = obj.matrix_world @ v.co
            for i in range(3):
                low[i] = min(low[i], p[i])
                high[i] = max(high[i], p[i])
    return low, high


def count_scene_tris(objs):
    total = 0
    for o in objs:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            total += len(o.data.loop_triangles)
    return total


# ---------------------------------------------------------------------------
# Fonte bitmap 5x7 para rotulos das pranchas
# ---------------------------------------------------------------------------
FONT_5X7 = {
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    "G": ["01111", "10000", "10000", "10111", "10001", "10001", "01110"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
    "J": ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
    "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "Q": ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "V": ["10001", "10001", "10001", "10001", "01010", "01010", "00100"],
    "W": ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
    "X": ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    "Z": ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
    "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
    "6": ["01110", "10000", "11110", "10001", "10001", "10001", "01110"],
    "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
    "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
    "9": ["01110", "10001", "10001", "01111", "00001", "00001", "01110"],
    ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
    ",": ["00000", "00000", "00000", "00000", "00100", "00100", "01000"],
    ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
    "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
    "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
    "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
    "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
    "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
    ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
    "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
    "#": ["01010", "01010", "11111", "01010", "11111", "01010", "01010"],
    "|": ["00100", "00100", "00100", "00100", "00100", "00100", "00100"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def draw_text(img_topdown, x0, y0, text, scale=2, color=(0.95, 0.96, 0.97, 1.0)):
    h, w, _ = img_topdown.shape
    cx = x0
    for ch in text.upper():
        glyph = FONT_5X7.get(ch, FONT_5X7[" "])
        for ry, row in enumerate(glyph):
            for rx, bit in enumerate(row):
                if bit == "1":
                    py0 = y0 + ry * scale
                    px0 = cx + rx * scale
                    py1 = min(h, py0 + scale)
                    px1 = min(w, px0 + scale)
                    if py0 >= 0 and px0 >= 0 and py0 < h and px0 < w:
                        img_topdown[py0:py1, px0:px1] = color
        cx += 6 * scale


# ---------------------------------------------------------------------------
# Estudio de renderizacao + composicao de pranchas
# ---------------------------------------------------------------------------
def setup_studio(tw, th, dark_car=False):
    scene = bpy.context.scene
    for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue

    scene.render.resolution_x = tw
    scene.render.resolution_y = th
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "Standard"

    world = bpy.data.worlds.new("studio_bg")
    if world.node_tree is None:
        world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if dark_car:
        # Fundo de estudio cinza-neutro equilibrado destacando preto fosco + carbono + faixa
        bg.inputs["Color"].default_value = (0.60, 0.61, 0.64, 1.0)
        bg.inputs["Strength"].default_value = 0.64
    else:
        bg.inputs["Color"].default_value = (0.68, 0.69, 0.71, 1.0)
        bg.inputs["Strength"].default_value = 0.78
    scene.world = world

    bpy.ops.mesh.primitive_plane_add(size=120.0, location=(0.0, 0.0, -0.002))
    ground = bpy.context.active_object
    ground.name = "_studio_floor"
    fl_col = (0.50, 0.51, 0.54, 1.0) if dark_car else (0.58, 0.59, 0.61, 1.0)
    ground.data.materials.append(make_material("_floor_mat", fl_col, roughness=0.90))

    if dark_car:
        # Luzes calibradas para evitar reflexo especular direto (fill fora do cone espelho da asa dianteira
        # nas cameras 3/4 frontal e distancia de pista; angulos amplos tipo softbox no lugar de sol pontual).
        lights = (
            ("key", 1.55, (0.48, 0.72, 1.0), 16.0),
            ("fill", 0.48, (-0.12, -0.95, 0.85), 34.0),
            ("rim", 0.82, (-0.92, 0.42, 0.80), 22.0),
            ("top", 0.26, (0.12, -0.08, 1.0), 40.0),
        )
    else:
        lights = (
            ("key", 1.80, (0.60, 0.70, 1.0), 12.0),
            ("fill", 0.58, (-0.70, -0.60, 0.55), 24.0),
            ("rim", 0.68, (-0.95, 0.35, 0.65), 18.0),
        )
    for name, energy, direction, angle_deg in lights:
        light = bpy.data.objects.new(name, bpy.data.lights.new(name, "SUN"))
        light.data.energy = energy
        light.data.angle = math.radians(angle_deg)
        light.rotation_euler = Vector(direction).to_track_quat("Z", "Y").to_euler()
        scene.collection.objects.link(light)

    cam = bpy.data.objects.new("sheet_cam", bpy.data.cameras.new("sheet_cam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam, ground


def render_tile(scene, cam, loc, target, ortho_scale=None, lens=54.0, folder=".", tag="v"):
    cam.location = Vector(loc)
    direction = (Vector(target) - Vector(loc)).normalized()
    if abs(direction.z) > 0.98:
        cam.rotation_euler = (0.0, 0.0, math.pi)
    else:
        cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    if ortho_scale is not None:
        cam.data.type = "ORTHO"
        cam.data.ortho_scale = ortho_scale
    else:
        cam.data.type = "PERSP"
        cam.data.lens = lens
    cam.data.clip_start = 0.03
    cam.data.clip_end = 150.0

    filepath = os.path.join(folder, f"{tag}.png")
    scene.render.filepath = filepath
    bpy.ops.render.render(write_still=True)

    img = bpy.data.images.load(filepath)
    w, h = img.size[0], img.size[1]
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    bpy.data.images.remove(img)
    return buf.reshape(h, w, 4)[::-1, :, :].copy()


def save_sheet_grid(out_png, tw, th, cols, rows, grid, header_line1, header_line2):
    header_h = 68
    pad = 8
    total_w = tw * cols + pad * (cols + 1)
    total_h = header_h + th * rows + pad * (rows + 1)
    sheet = np.empty((total_h, total_w, 4), dtype=np.float32)
    sheet[:, :] = (0.12, 0.13, 0.15, 1.0)

    draw_text(sheet, 16, 12, header_line1, scale=2, color=(0.96, 0.97, 0.98, 1.0))
    draw_text(sheet, 16, 38, header_line2, scale=2, color=(0.95, 0.55, 0.48, 1.0))

    for r, c, tile, label in grid:
        y0 = header_h + pad + r * (th + pad)
        x0 = pad + c * (tw + pad)
        sheet[y0:y0 + th, x0:x0 + tw] = tile
        sheet[y0:y0 + 30, x0:x0 + tw] = (0.10, 0.11, 0.13, 1.0)
        draw_text(sheet, x0 + 10, y0 + 8, label, scale=2, color=(0.96, 0.96, 0.96, 1.0))

    os.makedirs(os.path.dirname(os.path.abspath(out_png)), exist_ok=True)
    out = bpy.data.images.new("drf01_sheet", total_w, total_h, alpha=False)
    out.pixels.foreach_set(sheet[::-1, :, :].ravel())
    out.filepath_raw = out_png
    out.file_format = "PNG"
    out.save()
    bpy.data.images.remove(out)
    print("DRF01_SHEET_WRITTEN " + os.path.abspath(out_png))


def render_glb_views(glb_path, cam_specs, tw, th, dark_car=False):
    """Importa um GLB em cena limpa e renderiza um dicionario {tag: tile} nas cameras especificadas."""
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=glb_path)
    scene, cam, ground = setup_studio(tw, th, dark_car=dark_car)
    folder = tempfile.mkdtemp(prefix="drf01-ref-")
    out = {}
    try:
        for tag, loc, target, ortho_scale, lens, show_ground in cam_specs:
            ground.hide_render = not show_ground
            out[tag] = render_tile(scene, cam, loc, target, ortho_scale=ortho_scale, lens=lens,
                                   folder=folder, tag=tag)
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    return out


# ---------------------------------------------------------------------------
# Execucao das 4 fases (A, B, C, D)
# ---------------------------------------------------------------------------
def run_phase_a(args):
    """Fase A: Refino de forma e detalhes (§4.2) -> drf01-etapa2a.glb + prancha-etapa2a.png."""
    clear_scene()
    mats = create_materials(livery="clay", stripe_color=args.stripe_color)
    refs = build_show_car(mats, split_groups=False, with_decals=False)
    bpy.context.view_layer.update()

    tris = count_scene_tris(refs["all"])
    lo, hi = mesh_bounds(refs["all"])
    sz = hi - lo
    if tris > MAX_SHOW_TRIS:
        raise SystemExit(f"FASE A OVER BUDGET: {tris} > {MAX_SHOW_TRIS}")

    sfx = args.suffix
    glb_path = os.path.join(args.out_dir, f"drf01-etapa2a{sfx}.glb")
    sheet_path = os.path.join(args.out_dir, f"prancha-etapa2a{sfx}.png")
    file_info = export_glb(refs["all"], glb_path)

    cx = 0.5 * (X_FRONT_TIP + X_REAR_TIP)
    # Cameras principais (identicas as da prancha-prop para comparacao direta antes/depois)
    main_cams = [
        ("34", (6.9, 4.7, 2.25), (0.28, 0.0, 0.34), None, 54.0, True),
        ("side", (cx, 12.0, 0.50), (cx, 0.0, 0.50), 6.4, 54.0, False),
        ("top", (cx, 0.0, 12.0), (cx, 0.0, 0.0), 6.4, 54.0, False),
        ("front", (12.0, 0.0, 0.50), (0.0, 0.0, 0.50), 2.55, 54.0, False),
    ]
    detail_cams = [
        ("fw", (4.15, 1.85, 0.72), (2.60, 0.0, 0.17), None, 54.0, True),
        ("rw", (-4.15, 1.55, 1.05), (-2.38, 0.0, 0.68), None, 54.0, True),
        ("wheel", (2.55, 2.05, 0.52), (1.70, 0.81, 0.355), None, 65.0, True),
        ("cockpit", (1.88, 1.98, 1.24), (0.04, 0.28, 0.54), None, 44.0, True),
    ]

    # Renderiza DEPOIS (Etapa 2A)
    scene, cam, ground = setup_studio(args.tile_w, args.tile_h, dark_car=False)
    folder = tempfile.mkdtemp(prefix="drf01-2a-")
    after = {}
    try:
        for tag, loc, target, ortho_scale, lens, show_ground in main_cams + detail_cams:
            ground.hide_render = not show_ground
            after[tag] = render_tile(scene, cam, loc, target, ortho_scale=ortho_scale, lens=lens,
                                     folder=folder, tag=tag)
    finally:
        shutil.rmtree(folder, ignore_errors=True)

    # Renderiza ANTES (drf01-blocagem-prop.glb) exatamente nas mesmas 4 cameras!
    before = render_glb_views(args.prop_glb, main_cams, args.tile_w, args.tile_h, dark_car=False)

    grid = [
        (0, 0, before["34"], "ANTES (PROP)  3/4 FRONTAL"),
        (0, 1, after["34"], "DEPOIS (ETAPA 2A)  3/4 FRONTAL"),
        (0, 2, before["side"], "ANTES (PROP)  LATERAL"),
        (0, 3, after["side"], "DEPOIS (ETAPA 2A)  LATERAL"),
        (1, 0, before["top"], "ANTES (PROP)  TOPO"),
        (1, 1, after["top"], "DEPOIS (ETAPA 2A)  TOPO"),
        (1, 2, before["front"], "ANTES (PROP)  FRENTE"),
        (1, 3, after["front"], "DEPOIS (ETAPA 2A)  FRENTE"),
        (2, 0, after["fw"], "CLOSE 2A  ASA DIANTEIRA (3 PERFIS / 2 ESTAGIOS)"),
        (2, 1, after["rw"], "CLOSE 2A  ASA TRASEIRA (3 PERFIS, SEM BEAM WING)"),
        (2, 2, after["wheel"], "CLOSE 2A  RODA (PNEU/ARO SEPARADOS + FREIO)"),
        (2, 3, after["cockpit"], "CLOSE 2A  ESPELHO ERS + CAMERA T + WAKE BOARDS"),
    ]
    h1 = f"DRF-01 ETAPA 2A REFINO FORMA E DETALHES  |  TRIS: {tris} / {MAX_SHOW_TRIS}  |  ANTES (PROP) VS DEPOIS (2A)"
    h2 = f"L={sz.x:.3f}M  W={sz.y:.3f}M  H={sz.z:.3f}M  |  SHA256: {file_info['sha256'][:16]}..."
    save_sheet_grid(sheet_path, args.tile_w, args.tile_h, 4, 3, grid, h1, h2)
    print("PHASE_A_DONE", json.dumps({"tris": tris, "size_xyz": [round(v, 4) for v in sz], "file": file_info}))


def run_phase_b(args):
    """Fase B: Grupos nomeados para animacao (§4.3) + teste Z-mode vs X-mode -> drf01-etapa2b.glb."""
    clear_scene()
    mats = create_materials(livery="clay", stripe_color=args.stripe_color)
    refs = build_show_car(mats, split_groups=True, with_decals=False)
    bpy.context.view_layer.update()

    tris = count_scene_tris(refs["all"])
    lo, hi = mesh_bounds(refs["all"])
    sz = hi - lo
    if tris > MAX_SHOW_TRIS:
        raise SystemExit(f"FASE B OVER BUDGET: {tris} > {MAX_SHOW_TRIS}")

    sfx = args.suffix
    glb_path = os.path.join(args.out_dir, f"drf01-etapa2b{sfx}.glb")
    sheet_path = os.path.join(args.out_dir, f"prancha-etapa2b{sfx}.png")
    meta_path = os.path.join(args.out_dir, f"drf01-etapa2b{sfx}-pivots.json")

    # Exportar em Z-mode (pose neutra 0 deg)
    file_info = export_glb(refs["all"], glb_path)
    glb_info = inspect_glb_header(glb_path)

    # Documentacao completa de pivos e eixos (Blender Z-up e Three.js Y-up)
    pivot_doc = {
        "coordinate_note": "Blender Z-up (front +X, left +Y, up +Z) -> Three.js Y-up (front +X, up +Y, right +Z). rotZ_threejs = -rotY_blender.",
        "groups": {
            "aero_front_flap": {
                "pivot_blender_xyz_m": [round(v, 4) for v in PIVOT_FRONT_FLAP],
                "pivot_threejs_xyz_m": [round(PIVOT_FRONT_FLAP.x, 4), round(PIVOT_FRONT_FLAP.z, 4), round(-PIVOT_FRONT_FLAP.y, 4)],
                "hinge_axis_blender": "+Y",
                "hinge_axis_threejs": "+Z",
                "z_mode_deg_blender_y": 0.0,
                "x_mode_deg_blender_y": AERO_FRONT_XMODE_DEG,
                "z_mode_deg_threejs_z": 0.0,
                "x_mode_deg_threejs_z": -AERO_FRONT_XMODE_DEG,
            },
            "aero_rear_flap": {
                "pivot_blender_xyz_m": [round(v, 4) for v in PIVOT_REAR_FLAP],
                "pivot_threejs_xyz_m": [round(PIVOT_REAR_FLAP.x, 4), round(PIVOT_REAR_FLAP.z, 4), round(-PIVOT_REAR_FLAP.y, 4)],
                "hinge_axis_blender": "+Y",
                "hinge_axis_threejs": "+Z",
                "z_mode_deg_blender_y": 0.0,
                "x_mode_deg_blender_y": AERO_REAR_XMODE_DEG,
                "z_mode_deg_threejs_z": 0.0,
                "x_mode_deg_threejs_z": -AERO_REAR_XMODE_DEG,
            },
            "wheel_fl": {"pivot_blender_xyz_m": [X_FRONT_AXLE, WHEEL_CY_FRONT, WHEEL_R],
                         "pivot_threejs_xyz_m": [X_FRONT_AXLE, WHEEL_R, -WHEEL_CY_FRONT],
                         "spin_axis_blender": "+Y", "spin_axis_threejs": "+Z"},
            "wheel_fr": {"pivot_blender_xyz_m": [X_FRONT_AXLE, -WHEEL_CY_FRONT, WHEEL_R],
                         "pivot_threejs_xyz_m": [X_FRONT_AXLE, WHEEL_R, WHEEL_CY_FRONT],
                         "spin_axis_blender": "+Y", "spin_axis_threejs": "+Z"},
            "wheel_rl": {"pivot_blender_xyz_m": [X_REAR_AXLE, WHEEL_CY_REAR, WHEEL_R],
                         "pivot_threejs_xyz_m": [X_REAR_AXLE, WHEEL_R, -WHEEL_CY_REAR],
                         "spin_axis_blender": "+Y", "spin_axis_threejs": "+Z"},
            "wheel_rr": {"pivot_blender_xyz_m": [X_REAR_AXLE, -WHEEL_CY_REAR, WHEEL_R],
                         "pivot_threejs_xyz_m": [X_REAR_AXLE, WHEEL_R, WHEEL_CY_REAR],
                         "spin_axis_blender": "+Y", "spin_axis_threejs": "+Z"},
            "body": {"pivot_blender_xyz_m": [0.0, 0.0, 0.0], "pivot_threejs_xyz_m": [0.0, 0.0, 0.0]},
            "halo": {"pivot_blender_xyz_m": [0.0, 0.0, 0.0], "pivot_threejs_xyz_m": [0.0, 0.0, 0.0]},
        },
        "glb_nodes": glb_info["nodes"],
    }
    with open(meta_path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(pivot_doc, fh, indent=2, ensure_ascii=False)
        fh.write("\n")

    # Renderiza poses Z-mode e X-mode lado a lado (girando os objetos reais pelos pivos!)
    scene, cam, ground = setup_studio(args.tile_w, args.tile_h, dark_car=False)
    cx = 0.5 * (X_FRONT_TIP + X_REAR_TIP)
    cams = [
        ("34", (6.9, 4.7, 2.25), (0.28, 0.0, 0.34), None, 54.0, True),
        ("side", (cx, 12.0, 0.50), (cx, 0.0, 0.50), 6.4, 54.0, False),
        ("fw", (3.65, 1.55, 0.52), (2.70, 0.10, 0.16), None, 56.0, True),
        ("rw", (-3.55, 1.35, 1.02), (-2.44, 0.0, 0.80), None, 58.0, True),
    ]
    folder = tempfile.mkdtemp(prefix="drf01-2b-")
    z_tiles = {}
    x_tiles = {}
    try:
        # 1) Pose Z-mode (alta downforce, 0 deg)
        refs["aero_front_flap"].rotation_euler = (0.0, 0.0, 0.0)
        refs["aero_rear_flap"].rotation_euler = (0.0, 0.0, 0.0)
        bpy.context.view_layer.update()
        for tag, loc, target, ortho_scale, lens, show_ground in cams:
            ground.hide_render = not show_ground
            z_tiles[tag] = render_tile(scene, cam, loc, target, ortho_scale=ortho_scale, lens=lens,
                                       folder=folder, tag=f"z_{tag}")

        # 2) Pose X-mode (baixa resistencia, flaps abertos nos pivos)
        refs["aero_front_flap"].rotation_euler = (0.0, math.radians(AERO_FRONT_XMODE_DEG), 0.0)
        refs["aero_rear_flap"].rotation_euler = (0.0, math.radians(AERO_REAR_XMODE_DEG), 0.0)
        bpy.context.view_layer.update()
        for tag, loc, target, ortho_scale, lens, show_ground in cams:
            ground.hide_render = not show_ground
            x_tiles[tag] = render_tile(scene, cam, loc, target, ortho_scale=ortho_scale, lens=lens,
                                       folder=folder, tag=f"x_{tag}")
    finally:
        shutil.rmtree(folder, ignore_errors=True)

    grid = [
        (0, 0, z_tiles["34"], "Z-MODE (ALTA CARGA)  3/4 FRONTAL"),
        (0, 1, x_tiles["34"], "X-MODE (BAIXO ARRASTO)  3/4 FRONTAL"),
        (0, 2, z_tiles["side"], "Z-MODE  LATERAL"),
        (0, 3, x_tiles["side"], "X-MODE  LATERAL"),
        (1, 0, z_tiles["fw"], "Z-MODE  ASA DIANTEIRA (0 DEG)"),
        (1, 1, x_tiles["fw"], f"X-MODE  ASA DIANTEIRA ({AERO_FRONT_XMODE_DEG:+.0f} DEG Y)"),
        (1, 2, z_tiles["rw"], "Z-MODE  ASA TRASEIRA (0 DEG)"),
        (1, 3, x_tiles["rw"], f"X-MODE  ASA TRASEIRA ({AERO_REAR_XMODE_DEG:+.0f} DEG Y)"),
    ]
    h1 = f"DRF-01 ETAPA 2B GRUPOS ANIMAVEIS + AERO ATIVA Z-MODE / X-MODE  |  TRIS: {tris} / {MAX_SHOW_TRIS}"
    h2 = (
        f"PIVO FRONT=({PIVOT_FRONT_FLAP.x:.3f}, 0, {PIVOT_FRONT_FLAP.z:.3f})  "
        f"PIVO REAR=({PIVOT_REAR_FLAP.x:.3f}, 0, {PIVOT_REAR_FLAP.z:.3f})  |  "
        f"RODAS: WHEEL_FL/FR/RL/RR NO EIXO"
    )
    save_sheet_grid(sheet_path, args.tile_w, args.tile_h, 4, 2, grid, h1, h2)
    print("PHASE_B_DONE", json.dumps({"tris": tris, "size_xyz": [round(v, 4) for v in sz], "file": file_info}))


def run_phase_c(args):
    """Fase C: Pintura D4 B 'Tricolor de faixa' + numero parametrizado + DRF Data + REC/PE -> drf01-show."""
    sfx = args.suffix
    car_num = str(args.number)
    stripe_col = args.stripe_color
    decal_png = os.path.join(args.out_dir, f"drf01-decals-1024{sfx}.png")
    decal_info = generate_decal_atlas(decal_png, args.font, car_number=car_num, stripe_color=stripe_col)

    clear_scene()
    mats = create_materials(livery="d4b", decal_png=decal_png, stripe_color=stripe_col)
    refs = build_show_car(mats, split_groups=True, with_decals=True)
    bpy.context.view_layer.update()

    tris = count_scene_tris(refs["all"])
    lo, hi = mesh_bounds(refs["all"])
    sz = hi - lo
    if tris > MAX_SHOW_TRIS:
        raise SystemExit(f"FASE C OVER BUDGET: {tris} > {MAX_SHOW_TRIS}")

    glb_path = os.path.join(args.out_dir, f"drf01-show{sfx}.glb")
    sheet_path = os.path.join(args.out_dir, f"prancha-show{sfx}.png")
    meta_path = os.path.join(args.out_dir, f"drf01-show{sfx}-meta.json")
    file_info = export_glb(refs["all"], glb_path)
    glb_info = inspect_glb_header(glb_path)

    with open(meta_path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump({
            "livery": f"D4 B Tricolor de faixa (preto fosco + faixa {stripe_col}/#f1f1ee separada)",
            "car_number": car_num,
            "stripe_color": stripe_col,
            "swappable_stripe_materials": ["mat_livery_stripe_primary", "mat_livery_stripe_secondary"],
            "decal_atlas": decal_info,
            "glb_materials": glb_info["materials"],
            "glb_images": glb_info["images"],
            "glb_nodes": glb_info["nodes"],
        }, fh, indent=2, ensure_ascii=False)
        fh.write("\n")

    scene, cam, ground = setup_studio(args.tile_w, args.tile_h, dark_car=True)
    cx = 0.5 * (X_FRONT_TIP + X_REAR_TIP)
    cams = [
        ("34", (6.9, 4.7, 2.25), (0.28, 0.0, 0.34), None, 54.0, True),
        ("rear34", (-6.2, 4.2, 2.05), (-0.45, 0.0, 0.42), None, 54.0, True),
        ("side", (cx, 12.0, 0.50), (cx, 0.0, 0.50), 6.4, 54.0, False),
        ("top", (cx, 0.0, 12.0), (cx, 0.0, 0.0), 6.4, 54.0, False),
        ("front", (12.0, 0.0, 0.50), (0.0, 0.0, 0.50), 2.55, 54.0, False),
        ("close_num_nose", (2.65, 0.65, 1.38), (1.58, 0.0, 0.52), None, 56.0, True),
        ("close_num_fin", (-1.05, 1.65, 0.82), (-1.05, 0.15, 0.66), None, 58.0, True),
        ("close_drfdata", (-0.30, 2.05, 0.60), (-0.30, 0.78, 0.50), None, 58.0, True),
        ("close_recpe", (1.06, 1.40, 0.56), (1.06, 0.28, 0.44), None, 62.0, True),
        ("close_rw_decals", (-3.85, 1.35, 1.02), (-2.44, 0.10, 0.80), None, 54.0, True),
    ]
    folder = tempfile.mkdtemp(prefix="drf01-show-")
    tiles = {}
    try:
        for tag, loc, target, ortho_scale, lens, show_ground in cams:
            ground.hide_render = not show_ground
            tiles[tag] = render_tile(scene, cam, loc, target, ortho_scale=ortho_scale, lens=lens,
                                     folder=folder, tag=tag)
    finally:
        shutil.rmtree(folder, ignore_errors=True)

    scene2, cam2, ground2 = scene, cam, ground
    folder2 = tempfile.mkdtemp(prefix="drf01-show2-")
    try:
        ground2.hide_render = False
        tiles["close_wheel"] = render_tile(scene2, cam2, (2.55, 2.05, 0.52), (1.70, 0.81, 0.355),
                                           lens=65.0, folder=folder2, tag="cw")
        tiles["close_cockpit"] = render_tile(scene2, cam2, (1.88, 1.98, 1.24), (0.04, 0.28, 0.54),
                                             lens=44.0, folder=folder2, tag="cc")
    finally:
        shutil.rmtree(folder2, ignore_errors=True)

    grid = [
        (0, 0, tiles["34"], "SHOW CAR  3/4 FRONTAL"),
        (0, 1, tiles["rear34"], "SHOW CAR  3/4 TRASEIRA"),
        (0, 2, tiles["side"], "SHOW CAR  LATERAL"),
        (0, 3, tiles["top"], "SHOW CAR  TOPO"),
        (1, 0, tiles["front"], "SHOW CAR  FRENTE"),
        (1, 1, tiles["close_num_nose"], f"CLOSE  NUMERO {car_num} (BICO)"),
        (1, 2, tiles["close_num_fin"], f"CLOSE  NUMERO {car_num} (COBERTURA MOTOR)"),
        (1, 3, tiles["close_drfdata"], "CLOSE  PATROCINIO DRF DATA (SIDEPOD)"),
        (2, 0, tiles["close_recpe"], "CLOSE  PATROCINIO REC/PE (BICO/MONOCOQUE)"),
        (2, 1, tiles["close_rw_decals"], "CLOSE  ASA TRASEIRA (DRF DATA + REC/PE)"),
        (2, 2, tiles["close_wheel"], "CLOSE  RODA (ARO/PNEU/FREIO)"),
        (2, 3, tiles["close_cockpit"], "CLOSE  COCKPIT + ESPELHO ERS + CAMERA T"),
    ]
    h1 = f"DRF-01 SHOW CAR {sfx.upper()}  NUM={car_num}  FAIXA={stripe_col.upper()}  |  TRIS: {tris} / {MAX_SHOW_TRIS}"
    h2 = f"L={sz.x:.3f}M  W={sz.y:.3f}M  H={sz.z:.3f}M  |  ATLAS: 1024X512  |  SHA256: {file_info['sha256'][:16]}..."
    save_sheet_grid(sheet_path, args.tile_w, args.tile_h, 4, 3, grid, h1, h2)
    print("PHASE_C_DONE", json.dumps({"tris": tris, "size_xyz": [round(v, 4) for v in sz], "file": file_info, "decal": decal_info}))


def run_phase_d(args):
    """Fase D: Versao leve (3-5k tris, asas simples, sem flaps, faixa trocavel) -> drf01-leve."""
    sfx = args.suffix
    stripe_col = args.stripe_color
    clear_scene()
    mats = create_materials(livery="d4b", decal_png=None, stripe_color=stripe_col)
    leve_obj = build_leve_car(mats)
    bpy.context.view_layer.update()

    tris = count_scene_tris([leve_obj])
    lo, hi = mesh_bounds([leve_obj])
    sz = hi - lo
    if not (LEVE_MIN_TRIS <= tris <= LEVE_MAX_TRIS):
        raise SystemExit(f"FASE D OUT OF BUDGET: {tris} fora de [{LEVE_MIN_TRIS}, {LEVE_MAX_TRIS}]")

    glb_path = os.path.join(args.out_dir, f"drf01-leve{sfx}.glb")
    show_glb = os.path.join(args.out_dir, f"drf01-show{sfx}.glb")
    sheet_path = os.path.join(args.out_dir, f"prancha-leve{sfx}.png")
    file_info = export_glb([leve_obj], glb_path)

    cx = 0.5 * (X_FRONT_TIP + X_REAR_TIP)
    comp_cams = [
        ("34", (6.9, 4.7, 2.25), (0.28, 0.0, 0.34), None, 54.0, True),
        ("side", (cx, 12.0, 0.50), (cx, 0.0, 0.50), 6.4, 54.0, False),
        ("top", (cx, 0.0, 12.0), (cx, 0.0, 0.0), 6.4, 54.0, False),
        ("front", (12.0, 0.0, 0.50), (0.0, 0.0, 0.50), 2.55, 54.0, False),
        ("track", (14.0, 9.5, 3.6), (0.0, 0.0, 0.35), None, 50.0, True),
    ]

    # Renderiza LEVE
    scene, cam, ground = setup_studio(args.tile_w, args.tile_h, dark_car=True)
    folder = tempfile.mkdtemp(prefix="drf01-leve-")
    leve_tiles = {}
    try:
        for tag, loc, target, ortho_scale, lens, show_ground in comp_cams:
            ground.hide_render = not show_ground
            leve_tiles[tag] = render_tile(scene, cam, loc, target, ortho_scale=ortho_scale, lens=lens,
                                          folder=folder, tag=tag)
    finally:
        shutil.rmtree(folder, ignore_errors=True)

    # Renderiza SHOW CAR nas mesmas 5 cameras!
    show_tiles = render_glb_views(show_glb, comp_cams, args.tile_w, args.tile_h, dark_car=True)

    # Prancha 4x2 (3/4, lateral, topo, distancia pista) ou 5x2 — 4x3 com frente tb!
    # Vamos usar 4x3 com 3/4, lateral, topo, frente, distancia + vista traseira 3/4!
    rear_cam = [("rear34", (-6.2, 4.2, 2.05), (-0.45, 0.0, 0.42), None, 54.0, True)]
    show_rear = render_glb_views(show_glb, rear_cam, args.tile_w, args.tile_h, dark_car=True)
    leve_rear = render_glb_views(glb_path, rear_cam, args.tile_w, args.tile_h, dark_car=True)

    grid = [
        (0, 0, show_tiles["34"], "SHOW CAR  3/4 FRONTAL"),
        (0, 1, leve_tiles["34"], f"LEVE ({tris} TRIS)  3/4 FRONTAL"),
        (0, 2, show_rear["rear34"], "SHOW CAR  3/4 TRASEIRA"),
        (0, 3, leve_rear["rear34"], f"LEVE ({tris} TRIS)  3/4 TRASEIRA"),
        (1, 0, show_tiles["side"], "SHOW CAR  LATERAL"),
        (1, 1, leve_tiles["side"], "LEVE  LATERAL"),
        (1, 2, show_tiles["top"], "SHOW CAR  TOPO"),
        (1, 3, leve_tiles["top"], "LEVE  TOPO"),
        (2, 0, show_tiles["front"], "SHOW CAR  FRENTE"),
        (2, 1, leve_tiles["front"], "LEVE  FRENTE"),
        (2, 2, show_tiles["track"], "SHOW CAR  DISTANCIA PISTA"),
        (2, 3, leve_tiles["track"], "LEVE  DISTANCIA PISTA (FUNDO)"),
    ]
    h1 = f"DRF-01 VERSAO LEVE {sfx.upper()} VS SHOW CAR  |  FAIXA={stripe_col.upper()}  |  TRIS LEVE: {tris} (ALVO 3000-5000)"
    h2 = f"L={sz.x:.3f}M  W={sz.y:.3f}M  H={sz.z:.3f}M  |  FAIXA TROCAVEL  |  SHA256: {file_info['sha256'][:16]}..."
    save_sheet_grid(sheet_path, args.tile_w, args.tile_h, 4, 3, grid, h1, h2)
    print("PHASE_D_DONE", json.dumps({"tris": tris, "size_xyz": [round(v, 4) for v in sz], "file": file_info}))


def main():
    args = parse_cli()
    if args.phase == "A":
        run_phase_a(args)
    elif args.phase == "B":
        run_phase_b(args)
    elif args.phase == "C":
        run_phase_c(args)
    elif args.phase == "D":
        run_phase_d(args)


main()

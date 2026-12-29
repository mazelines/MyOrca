# Blender background test fixture: two influences at each bend.
import bpy
from mathutils import Vector
from pathlib import Path
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.object.armature_add(enter_editmode=True)
rig=bpy.context.object
bones=rig.data.edit_bones
bones.remove(bones[0])
def bone(name,parent,head,tail):
    b=bones.new(name)
    b.head,b.tail=head,tail
    if parent:b.parent=bones[parent]
bone('Hips',None,(0,0,.9),(0,0,1.1))
bone('Spine','Hips',(0,0,1.1),(0,0,1.5))
bone('Head','Spine',(0,0,1.5),(0,0,1.75))
for s,suffix in [(1,'.L'),(-1,'.R')]:
    bone('UpperArm'+suffix,'Spine',(.2*s,0,1.42),(.5*s,.025,1.42))
    bone('Forearm'+suffix,'UpperArm'+suffix,(.5*s,.025,1.42),(.8*s,0,1.42))
    bone('Hand'+suffix,'Forearm'+suffix,(.8*s,0,1.42),(.93*s,0,1.42))
    bone('Thigh'+suffix,'Hips',(.13*s,0,.9),(.13*s,-.025,.5))
    bone('Shin'+suffix,'Thigh'+suffix,(.13*s,-.025,.5),(.13*s,0,.08))
    bone('Foot'+suffix,'Shin'+suffix,(.13*s,0,.08),(.13*s,-.18,.08))
bpy.ops.object.mode_set(mode='OBJECT')
for b in rig.data.bones:
    bpy.ops.mesh.primitive_cylinder_add(vertices=10,radius=.055,depth=b.length)
    o=bpy.context.object
    o.location=(b.head_local+b.tail_local)/2
    o.rotation_euler=(b.tail_local-b.head_local).to_track_quat('Z','Y').to_euler()
    o.vertex_groups.new(name=b.name).add(list(range(20)),1,'REPLACE')
    if b.parent:
        o.vertex_groups.new(name=b.parent.name).add([v.index for v in o.data.vertices if v.co.z<0],.25,'REPLACE')
    o.parent=rig
    o.modifiers.new('skin','ARMATURE').object=rig
bpy.ops.export_scene.fbx(filepath=str(Path.cwd()/'verification/weighted.fbx'),add_leaf_bones=False,bake_anim=False)

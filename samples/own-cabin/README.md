# A cabin model of your own

`van.glb` is an example for **Type › Your own model…** in the in-vehicle view of Play: the simple
cockpit of a delivery van with two displays. `make.py` builds it with Blender:

```sh
blender -b --factory-startup -P make.py -- van.glb
```

What HmiCraft looks for are four names: `ClusterDisplay`, `CenterDisplay`, `DriverEye` and
`PassengerEye`. The [tutorial](../../Docs/tutorial/in-vehicle-view.md#6-your-own-cabin-model) explains
them.

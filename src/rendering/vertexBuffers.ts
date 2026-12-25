import * as THREE from 'three/webgpu';

/** WebGPU draws nothing at all, and then the whole picture is black, once anything asks for more. WebGL counts single attributes and does not mind. */
export const MOST_BUFFERS = 8;
/** Copies from which three.js puts the places of an InstancedMesh into a vertex buffer. Below, they lie in a uniform buffer. */
const FEW = 1000;

/** How many vertex buffers a mesh can come to need: attributes that share an interleaved buffer count once. Some passes leave out a few of them, none adds any. */
export function vertexBuffers({ geometry, ...mesh }: THREE.Mesh): number {
  const buffers = new Set<unknown>(Object.values(geometry.attributes).map((a) => ((a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (a as THREE.InterleavedBufferAttribute).data : a)));
  const { instanceMatrix, instanceColor } = mesh as unknown as Partial<THREE.InstancedMesh>;
  return buffers.size + (instanceMatrix && instanceMatrix.count > FEW ? 1 : 0) + (instanceColor ? 1 : 0);
}

/** Everything below `root`, drawn or hidden, that WebGPU would refuse. */
export function overfull(root: THREE.Object3D): string[] {
  const found = new Set<string>();
  root.traverse((node) => {
    if (!(node as THREE.Mesh).geometry) return;
    const count = vertexBuffers(node as THREE.Mesh);
    if (count <= MOST_BUFFERS) return;
    const path: string[] = [];
    for (let n: THREE.Object3D | null = node; n && path.length < 4; n = n.parent) path.unshift(n.name || n.constructor.name);
    found.add(`${path.join('/')}: ${count} (${Object.keys((node as THREE.Mesh).geometry.attributes).join(', ')})`);
  });
  return [...found];
}

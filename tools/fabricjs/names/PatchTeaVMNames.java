import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.LinkedHashMap;
import java.util.Map;

import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassVisitor;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

/**
 * Makes TeaVM say what it named everything.
 *
 * TeaVM emits JavaScript names of its own choosing: DefaultAliasProvider turns
 * net.minecraft.client.Minecraft into nmc_Minecraft, MinifyingAliasProvider turns it into "a",
 * and both add _0/_1 suffixes when two names collide, in the order they are first asked for.
 * That answer cannot be recomputed later — it only exists inside the compiler — which is why a
 * loader that has to call into the compiled client needs it written down during the build.
 *
 * Two classes decide every name: DefaultAliasProvider and MinifyingAliasProvider, both of type
 * org.teavm.backend.javascript.codegen.AliasProvider, both constructed with nothing but a name
 * budget, so whichever one the workspace uses is patched the same way and no call site moves.
 *
 * The patch is one hook per accessor: the value about to be returned is kept in a fresh local,
 * the argument and the value are handed to fabricjs.Names, and the original value is returned
 * untouched. Nothing else in the method changes, no branch is added, and the method's behaviour
 * is identical with or without the patch — the build produces the same client, plus a table.
 *
 * Usage: java PatchTeaVMNames DefaultAliasProvider.class MinifyingAliasProvider.class
 * Files are patched in place. Exits 1 if a file could not be patched, 2 if a class had none of
 * the expected accessors (TeaVM changed shape: the patch needs a look, not a guess).
 */
public class PatchTeaVMNames {
	static final String NAMES = "fabricjs/Names";
	static final String SCOPED = "Lorg/teavm/backend/javascript/codegen/ScopedName;";
	static final String STRING = "Ljava/lang/String;";

	/** accessor name -> { hook in fabricjs.Names, argument type, return type } */
	static final Map<String, String[]> HOOKS = new LinkedHashMap<>();

	static {
		HOOKS.put("getClassAlias", new String[] { "exitClass", STRING, SCOPED });
		HOOKS.put("getFunctionAlias", new String[] { "exitFunction", STRING, SCOPED });
		HOOKS.put("getClassInitAlias", new String[] { "exitClassInit", STRING, SCOPED });
		HOOKS.put("getMethodAlias", new String[] { "exitInstanceMethod", "Lorg/teavm/model/MethodDescriptor;", STRING });
		HOOKS.put("getStaticMethodAlias", new String[] { "exitStaticMethod", "Lorg/teavm/model/MethodReference;", SCOPED });
		HOOKS.put("getFieldAlias", new String[] { "exitInstanceField", "Lorg/teavm/model/FieldReference;", STRING });
		HOOKS.put("getStaticFieldAlias", new String[] { "exitStaticField", "Lorg/teavm/model/FieldReference;", SCOPED });
	}

	public static void main(String[] args) throws Exception {
		if (args.length == 0) {
			System.err.println("usage: java PatchTeaVMNames AliasProvider.class...");
			System.exit(1);
		}
		int total = 0;
		int classes = 0;
		for (String arg : args) {
			Path p = Paths.get(arg);
			// the interface lives in the same directory and has no bodies: skip it, not a failure
			if ((new ClassReader(Files.readAllBytes(p)).getAccess() & Opcodes.ACC_INTERFACE) != 0) {
				System.out.println("fabricjs: " + p.getFileName() + " — interface, nothing to hook");
				continue;
			}
			int hooks = patch(p);
			if (hooks < 0) {
				System.err.println("fabricjs: " + p.getFileName() + " has none of the alias accessors — TeaVM changed");
				System.exit(2);
			}
			if (hooks == 0) {
				System.err.println("fabricjs: " + p.getFileName() + " did not take the patch");
				System.exit(1);
			}
			System.out.println("fabricjs: " + p.getFileName() + " — " + hooks + " accessors record their names");
			total += hooks;
			classes++;
		}
		if (total == 0) {
			System.err.println("fabricjs: nothing was hooked — is this a TeaVM jar?");
			System.exit(2);
		}
		System.out.println("fabricjs: " + total + " accessors patched in " + classes + " class(es)");
	}

	/** @return how many accessors were hooked, 0 if the file could not be written, -1 if none matched */
	static int patch(Path p) throws Exception {
		byte[] original = Files.readAllBytes(p);
		ClassReader cr = new ClassReader(original);
		final String owner = cr.getClassName();
		if (!owner.endsWith("AliasProvider")) {
			System.err.println("fabricjs: " + owner + " is not an AliasProvider — skipping");
			return 0;
		}
		ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
		final int[] hooked = { 0 };
		final int[] locals = { 0 };
		final boolean[] seen = { false };

		cr.accept(new ClassVisitor(Opcodes.ASM9, cw) {
			@Override
			public MethodVisitor visitMethod(int access, String name, String desc, String signature, String[] exceptions) {
				MethodVisitor mv = super.visitMethod(access, name, desc, signature, exceptions);
				String[] hook = HOOKS.get(name);
				if (hook == null || !desc.equals("(" + hook[1] + ")" + hook[2])) return mv;
				seen[0] = true;
				hooked[0]++;
				// a slot of its own per method: past every local the method declares, and
				// COMPUTE_MAXS widens the frame so the verifier is happy with it.
				final int slot = 1000 + locals[0]++;
				final String hookDesc = "(" + hook[1] + hook[2] + ")V";
				return new MethodVisitor(Opcodes.ASM9, mv) {
					@Override
					public void visitInsn(int opcode) {
						if (opcode == Opcodes.ARETURN) {
							super.visitVarInsn(Opcodes.ASTORE, slot);
							super.visitVarInsn(Opcodes.ALOAD, 1);
							super.visitVarInsn(Opcodes.ALOAD, slot);
							super.visitMethodInsn(Opcodes.INVOKESTATIC, NAMES, hook[0], hookDesc, false);
							super.visitVarInsn(Opcodes.ALOAD, slot);
						}
						super.visitInsn(opcode);
					}
				};
			}
		}, 0);

		if (!seen[0]) return -1;

		byte[] patched = cw.toByteArray();
		if (indexOf(patched, NAMES.getBytes("UTF-8")) < 0) return 0;
		Files.write(p, patched);
		return hooked[0];
	}

	static int indexOf(byte[] haystack, byte[] needle) {
		outer:
		for (int i = 0; i <= haystack.length - needle.length; i++) {
			for (int j = 0; j < needle.length; j++) {
				if (haystack[i + j] != needle[j]) continue outer;
			}
			return i;
		}
		return -1;
	}
}

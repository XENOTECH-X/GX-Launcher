import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassVisitor;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

/**
 * Makes TeaVM mark where it wrote each call, so a call-site mixin can be spliced into the
 * client's JavaScript before it runs.
 *
 * Two places matter, both in 0.13.1's AST backend:
 *
 *   StatementRenderer.visit(InvocationExpr)  writes the text of one call expression
 *   MethodBodyRenderer.render(MethodNode, boolean)  says which method that text belongs to
 *
 * The patch adds two statements: `Spans.enter(writer, expr)` on the way in and
 * `Spans.exit(writer)` before the return, plus `Spans.enterMethod(ref)` / `exitMethod()`
 * around a method body. Nothing else changes, no branch is added, and none of it runs
 * unless -Dfabricjs.spans is set — with the property absent the patched compiler emits
 * exactly the client it emitted before.
 *
 * Nothing here guesses: if the two methods are not found with the descriptors this was
 * written against, the class is left alone and the whole patch exits 2, so the build stops
 * in two minutes instead of forty. It never half-patches.
 *
 * Usage: java PatchTeaVMSpans <StatementRenderer.class> <MethodBodyRenderer.class>
 * Both are patched in place.
 */
public class PatchTeaVMSpans {
	static final String SPANS = "fabricjs/Spans";
	static final String RENDERER = "org/teavm/backend/javascript/rendering/StatementRenderer";
	static final String BODY = "org/teavm/backend/javascript/rendering/MethodBodyRenderer";
	static final String WRITER = "Lorg/teavm/backend/javascript/codegen/SourceWriter;";
	static final String EXPR = "Lorg/teavm/ast/InvocationExpr;";
	static final String METHOD_REF = "Lorg/teavm/model/MethodReference;";
	static final String NODE = "Lorg/teavm/ast/MethodNode;";
	static final int ASM = Opcodes.ASM9;

	/** which class each file is, by the class it declares */
	public static void main(String[] args) throws Exception {
		if (args.length == 0) {
			System.err.println("usage: java PatchTeaVMSpans <StatementRenderer.class> <MethodBodyRenderer.class>");
			System.exit(1);
		}
		int patchedClasses = 0;
		for (String arg : args) {
			Path p = Paths.get(arg);
			String internal = new ClassReader(Files.readAllBytes(p)).getClassName();
			int hooks;
			if (internal.equals(RENDERER)) {
				hooks = patchCalls(p, internal);
			} else if (internal.equals(BODY)) {
				hooks = patchMethodBodies(p, internal);
			} else {
				System.err.println("fabricjs: " + arg + " is " + internal + ", not a class this patch knows");
				System.exit(2);
				return;
			}
			if (hooks <= 0) {
				System.err.println("fabricjs: " + internal + " has no method to hook — TeaVM changed shape,"
						+ " so the span patch cannot be applied. Nothing was written.");
				System.exit(2);
			}
			System.out.println("fabricjs: " + internal + " — " + hooks + " hook(s)");
			patchedClasses++;
		}
		if (patchedClasses < 2) {
			System.err.println("fabricjs: only " + patchedClasses + " of the 2 classes were patched");
			System.exit(1);
		}
	}

	/** StatementRenderer: mark the text of every call expression it writes */
	static int patchCalls(Path file, String internal) throws Exception {
		byte[] original = Files.readAllBytes(file);
		ClassReader reader = new ClassReader(original);
		ClassWriter cw = new ClassWriter(reader, ClassWriter.COMPUTE_MAXS);
		int[] hooks = { 0 };

		reader.accept(new ClassVisitor(ASM, cw) {
			@Override
			public MethodVisitor visitMethod(int access, String name, String desc, String sig, String[] ex) {
				MethodVisitor mv = super.visitMethod(access, name, desc, sig, ex);
				if (!name.equals("visit") || !desc.equals("(" + EXPR + ")V")) {
					return mv;
				}
				hooks[0]++;
				return new MethodVisitor(ASM, mv) {
					@Override
					public void visitCode() {
						super.visitCode();
						mv.visitVarInsn(Opcodes.ALOAD, 0);
						mv.visitFieldInsn(Opcodes.GETFIELD, internal, "writer", WRITER);
						mv.visitVarInsn(Opcodes.ALOAD, 1);
						mv.visitMethodInsn(Opcodes.INVOKESTATIC, SPANS, "enter",
								"(" + WRITER + EXPR + ")V", false);
					}

					@Override
					public void visitInsn(int opcode) {
						if (opcode == Opcodes.RETURN) {
							mv.visitVarInsn(Opcodes.ALOAD, 0);
							mv.visitFieldInsn(Opcodes.GETFIELD, internal, "writer", WRITER);
							mv.visitMethodInsn(Opcodes.INVOKESTATIC, SPANS, "exit", "(" + WRITER + ")V", false);
						}
						super.visitInsn(opcode);
					}
				};
			}
		}, 0);

		Files.write(file, cw.toByteArray());
		return hooks[0];
	}

	/** MethodBodyRenderer: say which method the next text belongs to */
	static int patchMethodBodies(Path file, String internal) throws Exception {
		byte[] original = Files.readAllBytes(file);
		ClassReader reader = new ClassReader(original);
		ClassWriter cw = new ClassWriter(reader, ClassWriter.COMPUTE_MAXS);
		int[] hooks = { 0 };

		reader.accept(new ClassVisitor(ASM, cw) {
			@Override
			public MethodVisitor visitMethod(int access, String name, String desc, String sig, String[] ex) {
				MethodVisitor mv = super.visitMethod(access, name, desc, sig, ex);
				if (!name.equals("render") || !desc.equals("(" + NODE + "Z)V")) {
					return mv;
				}
				hooks[0]++;
				final boolean isStatic = (access & Opcodes.ACC_STATIC) != 0;
				return new MethodVisitor(ASM, mv) {
					@Override
					public void visitCode() {
						super.visitCode();
						mv.visitVarInsn(Opcodes.ALOAD, isStatic ? 0 : 1);
						mv.visitMethodInsn(Opcodes.INVOKEVIRTUAL, "org/teavm/ast/MethodNode", "getReference",
								"()" + METHOD_REF, false);
						mv.visitMethodInsn(Opcodes.INVOKESTATIC, SPANS, "enterMethod", "(" + METHOD_REF + ")V", false);
					}

					@Override
					public void visitInsn(int opcode) {
						if (opcode == Opcodes.RETURN) {
							mv.visitMethodInsn(Opcodes.INVOKESTATIC, SPANS, "exitMethod", "()V", false);
						}
						super.visitInsn(opcode);
					}
				};
			}
		}, 0);

		Files.write(file, cw.toByteArray());
		return hooks[0];
	}
}

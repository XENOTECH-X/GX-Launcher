package fabricjs;

import java.io.OutputStreamWriter;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;

import org.teavm.backend.javascript.codegen.ScopedName;
import org.teavm.model.FieldReference;
import org.teavm.model.MethodDescriptor;
import org.teavm.model.MethodReference;

/**
 * Records what TeaVM called every class, method and field it emitted.
 *
 * The compiler assigns the JavaScript names itself (DefaultAliasProvider makes them readable,
 * MinifyingAliasProvider makes them "a", "b", "c"), and the choice is made deep inside the
 * toolchain, so the only place that knows the answer is the alias provider. PatchTeaVMNames
 * calls the exit* methods below from inside each of them, right before they return, so this
 * class sees the pair (Java name, JavaScript name) for everything in the bundle.
 *
 * Output is a TSV, one line per symbol, appended as the build goes:
 *
 *   class           net.minecraft.client.Minecraft                     nmc_Minecraft
 *   instanceMethod  method_1551()V                                    a
 *   staticMethod    net.minecraft.client.Minecraft#getInstance()Lnet/minecraft/client/Minecraft;
 *   instanceField   method_5837                                       c
 *
 * Class names are dotted (TeaVM's own form, the same one getClassAlias is handed); type names
 * inside a method descriptor keep their slashes, so the descriptor is the JVM one a class file
 * already carries.
 *
 * A build has several alias providers and several TeaVM runs (client, server worker, mesh
 * worker), so lines repeat and the converter dedupes. The path comes from
 * -Dfabricjs.names=<file>; without it the build writes ./fabricjs-names.tsv.
 *
 * Compiled against the workspace's own teavm-core and copied into that jar, so it shares the
 * toolchain's classloader: no dependencies, nothing to install.
 */
public final class Names {
	private static PrintWriter out;
	private static boolean failed;

	private Names() {
	}

	private static PrintWriter out() {
		if (out == null) {
			String path = System.getProperty("fabricjs.names", "fabricjs-names.tsv");
			try {
				out = new PrintWriter(new OutputStreamWriter(new FileOutputStream(path, true), StandardCharsets.UTF_8));
				Runtime.getRuntime().addShutdownHook(new Thread(() -> { synchronized (Names.class) { out.flush(); } }));
			} catch (Exception e) {
				System.err.println("fabricjs: cannot write " + path + ": " + e);
				failed = true;
				out = new PrintWriter(new java.io.StringWriter());
			}
		}
		return out;
	}

	private static void line(String kind, String symbol, String alias) {
		if (symbol == null || alias == null) return;
		PrintWriter w = out();
		synchronized (Names.class) {
			w.print(kind);
			w.print('\t');
			w.print(clean(symbol));
			w.print('\t');
			w.print(clean(alias));
			w.println();
			w.flush();
		}
	}

	private static String clean(String s) {
		return s.replace('\t', ' ').replace('\n', ' ').replace('\r', ' ');
	}

	public static void exitClass(String name, ScopedName alias) {
		if (alias != null) line("class", name, alias.name);
	}

	public static void exitClassInit(String name, ScopedName alias) {
		if (alias != null) line("classInit", name, alias.name);
	}

	public static void exitFunction(String name, ScopedName alias) {
		if (alias != null) line("function", name, alias.name);
	}

	/** Instance methods are named per descriptor, not per class: one JavaScript name is shared. */
	/**
	 * Instance methods are named per descriptor, not per class: one JavaScript name is shared by
	 * every class that has method_1551(). MethodDescriptor.toString() is the JVM descriptor
	 * ("method_1551()V", "(Lnet/minecraft/item/ItemStack;)V"), which is what a jar already has.
	 */
	public static void exitInstanceMethod(MethodDescriptor method, String alias) {
		if (method != null) line("instanceMethod", method.toString(), alias);
	}

	public static void exitStaticMethod(MethodReference method, ScopedName alias) {
		if (method != null && alias != null) {
			line("staticMethod", method.getClassName() + "#" + method.getDescriptor(), alias.name);
		}
	}

	/** FieldReference in TeaVM 0.13 carries no descriptor: a field is a class and a name. */
	public static void exitInstanceField(FieldReference field, String alias) {
		if (field != null) line("instanceField", field.getFieldName(), alias);
	}

	public static void exitStaticField(FieldReference field, ScopedName alias) {
		if (field != null && alias != null) {
			line("staticField", field.getClassName() + "#" + field.getFieldName(), alias.name);
		}
	}

	public static boolean failed() {
		return failed;
	}
}

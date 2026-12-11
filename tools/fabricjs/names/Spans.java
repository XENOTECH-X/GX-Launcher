package fabricjs;

import java.io.PrintWriter;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.Map;

import org.teavm.ast.InvocationExpr;
import org.teavm.backend.javascript.codegen.SourceWriter;
import org.teavm.model.MethodReference;

/**
 * Writes down where every call in the client ended up, so a mixin that patches a call
 * site can be spliced into the JavaScript before it is evaluated.
 *
 * The name recorder answers "what is TitleScreen called". This answers a different
 * question: "where is the call to createPauseMenu inside TitleScreen.init". TeaVM knows,
 * only while it is writing that call, and nothing in the finished client keeps the
 * answer — so it is written down here, as a marker pair around the call's text:
 *
 *   a3.c4(/*@s123*&#47;b,c/*@e123*&#47;)
 *
 * and a line in the sidecar file:
 *
 *   123  net.minecraft.client.gui.screens.TitleScreen.init()V  net.minecraft.client.gui.screens.PauseScreen.createPauseMenu()V  DYNAMIC  1
 *
 * The ordinal is the position among calls to the same method inside the same method,
 * which is what @At(ordinal=...) means. Call-site mixins are resolved by (method,
 * callee, ordinal), so no bytecode index is needed and TeaVM is free to inline,
 * reorder or duplicate as it likes — the call that a mixin asked for is still the
 * call that got marked.
 *
 * Enabled by -Dfabricjs.spans=<sidecar path>. With the property absent every hook
 * returns immediately: the build produces the same client it would without the patch,
 * byte for byte.
 *
 * Thread-safety: TeaVM renders classes concurrently, so the per-method stacks are
 * thread-local and the id/ordinal counters are synchronized.
 */
public final class Spans {
    private static final boolean ON = System.getProperty("fabricjs.spans") != null;
    private static final String FILE = System.getProperty("fabricjs.spans", "");

    private static final ThreadLocal<Deque<String>> METHODS = ThreadLocal.withInitial(ArrayDeque::new);
    private static final ThreadLocal<Deque<Integer>> OPEN = ThreadLocal.withInitial(ArrayDeque::new);
    private static final Map<String, Integer> ORDINAL = new HashMap<>();

    private static PrintWriter out;
    private static int next = 1;
    private static int written = 0;

    private Spans() {
    }

    /** a method is about to be rendered; continuations of the same method push it again */
    public static void enterMethod(MethodReference method) {
        if (!ON) {
            return;
        }
        METHODS.get().push(key(method));
        open();
    }

    public static void exitMethod() {
        if (!ON) {
            return;
        }
        METHODS.get().poll();
    }

    /** a call is about to be written: open a span and record what it is */
    public static void enter(SourceWriter writer, InvocationExpr expr) {
        if (!ON) {
            return;
        }
        String method = METHODS.get().peek();
        if (method == null) {
            method = "";
        }
        String callee = key(expr.getMethod());
        String site = method + '|' + callee;

        int ordinal;
        int id;
        synchronized (Spans.class) {
            Integer seen = ORDINAL.get(site);
            ordinal = seen == null ? 1 : seen + 1;
            ORDINAL.put(site, ordinal);
            id = next++;
            written++;
        }

        OPEN.get().push(id);
        writer.append("/*@s").append(id).append("*/");
        record(id, method, callee, expr.getType() == null ? "?" : expr.getType().name(), ordinal);
    }

    /** the call's text has been written: close its span */
    public static void exit(SourceWriter writer) {
        if (!ON) {
            return;
        }
        Integer id = OPEN.get().poll();
        if (id == null) {
            return;
        }
        writer.append("/*@e").append(id).append("*/");
    }

    /** how many spans were written, for the build's own verification step */
    public static int written() {
        synchronized (Spans.class) {
            return written;
        }
    }

    private static void record(int id, String method, String callee, String type, int ordinal) {
        open();
        synchronized (Spans.class) {
            out.println(id + "\t" + method + "\t" + callee + "\t" + type + "\t" + ordinal);
            out.flush();
        }
    }

    private static synchronized void open() {
        if (out != null || FILE.isEmpty()) {
            return;
        }
        try {
            PrintWriter writer = new PrintWriter(Files.newBufferedWriter(Paths.get(FILE)));
            writer.println("# fabricjs spans 1: id, method, callee, call type, ordinal");
            writer.flush();
            out = writer;
            Runtime.getRuntime().addShutdownHook(new Thread(Spans::close));
        } catch (Exception e) {
            // a build that asked for spans and cannot write them is a failed build, not a quiet one
            throw new IllegalStateException("fabricjs: cannot write the span table to " + FILE, e);
        }
    }

    private static synchronized void close() {
        if (out != null) {
            out.flush();
            out.close();
            out = null;
        }
    }

    /** `owner.name(args)ret` with a dotted owner, the same shape names.json uses */
    static String key(MethodReference method) {
        if (method == null) {
            return "";
        }
        return method.getClassName() + '.' + method.getDescriptor().toString();
    }
}

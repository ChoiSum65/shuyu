package cn.shuyu.catalog;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** One taxonomy for publishing, cached ISBN metadata and catalog queries. */
public final class BookCategories {
    private BookCategories() {}

    private static final Set<String> NAMES = Set.of(
        "小说","文学","历史传记","人文社科","心理成长","艺术漫画",
        "科普科技","经管职场","生活休闲","少儿绘本","学习教育","其他");
    private static final Map<String,String> LEGACY = Map.of(
        "社科","人文社科","心理","心理成长","艺术","艺术漫画","科普","科普科技","生活","生活休闲");

    public static String canonical(String name) {
        return LEGACY.getOrDefault(name, name);
    }

    static boolean supported(String name) {
        return NAMES.contains(name);
    }

    public static List<String> storedNames(String name) {
        String current = canonical(name);
        for (var entry : LEGACY.entrySet()) {
            if (entry.getValue().equals(current)) return List.of(current, entry.getKey());
        }
        return List.of(current);
    }

    static String infer(String clc, String keyword, String title, String summary) {
        String code = clc == null ? "" : clc.strip().toUpperCase(Locale.ROOT);
        String topic = (keyword + " " + title).toLowerCase(Locale.ROOT);
        if (topic.matches("(?s).*(教材|教辅|备考|习题集|考试用书|textbook).*")) return "学习教育";
        if (topic.matches("(?s).*(儿童文学|少儿|幼儿|绘本|童话|juvenile|children's|picture book).*")) return "少儿绘本";
        if (!code.isEmpty()) {
            if (code.startsWith("I28") || code.matches("I[3-7]\\d{1,3}\\.8.*")) return "少儿绘本";
            if (code.startsWith("I24") || code.matches("I[3-7]\\d{1,3}\\.4.*")) return "小说";
            if (code.startsWith("B84")) return "心理成长";
            if (code.startsWith("TS97") || code.startsWith("C913") || code.startsWith("K928.9")) return "生活休闲";
            if (code.startsWith("C93")) return "经管职场";
            return switch (code.charAt(0)) {
                case 'I' -> "文学";
                case 'K' -> "历史传记";
                case 'F' -> "经管职场";
                case 'J' -> "艺术漫画";
                case 'H' -> "学习教育";
                case 'G' -> code.startsWith("G4") || code.startsWith("G6") ? "学习教育" : "人文社科";
                case 'A','B','C','D','E' -> "人文社科";
                case 'N','O','P','Q','R','S','T','U','V','X' -> "科普科技";
                default -> inferText(topic);
            };
        }
        String category = inferText(topic);
        return category.isEmpty() ? inferText(summary.toLowerCase(Locale.ROOT)) : category;
    }

    private static String inferText(String text) {
        if (text.matches("(?s).*(漫画|绘画|艺术|摄影|美术|书法|音乐|电影|painting|comics|graphic novel|design).*")) return "艺术漫画";
        if (text.matches("(?s).*(小说|科幻|武侠|推理|悬疑|\\bfiction\\b|\\bnovels?\\b|fantasy|mystery).*")) return "小说";
        if (text.matches("(?s).*(文学|散文|诗歌|随笔|戏剧|书信|poetry|literature|essays).*")) return "文学";
        if (text.matches("(?s).*(历史|传记|回忆录|史学|history|biograph|memoir).*")) return "历史传记";
        if (text.matches("(?s).*(psycholog|self.help|心理|情绪|认知|精神分析|疗愈|自我成长).*")) return "心理成长";
        if (text.matches("(?s).*(经济|企业管理|商业|金融|投资|职场|business|economics|finance|management).*")) return "经管职场";
        if (text.matches("(?s).*(教育|外语|英语|词典|学习方法|education|language learning).*")) return "学习教育";
        if (text.matches("(?s).*(社科|社会|政治|法律|哲学|宗教|人文|sociolog|politic|philosoph|social science).*")) return "人文社科";
        if (text.matches("(?s).*(美食|料理|烹饪|家居|旅行|游记|收纳|园艺|养生|健身|cooking|lifestyle|travel).*")) return "生活休闲";
        if (text.matches("(?s).*(科普|科学|物理|化学|生物|天文|宇宙|数学|计算机|编程|算法|工程|技术|人工智能|science|physics|comput).*")) return "科普科技";
        return "";
    }
}

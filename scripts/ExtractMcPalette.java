import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.*;
import java.lang.reflect.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;
import java.util.zip.*;
import javax.imageio.ImageIO;

/**
 * Extracts authoritative Minecraft 26.4.1 MapColor palette, block registry,
 * flammability/support metadata, EN/RU translations, and 16x16 top-face texture atlas
 * directly from the local 26.4.1.jar and .minecraft assets.
 */
public class ExtractMcPalette {
    static final int TILE_SIZE = 16;
    static final int ATLAS_COLS = 16;

    // Blocks explicitly kept even if matched by broad suffix filters
    static final Set<String> EXACT_ALLOWED = new HashSet<>(Arrays.asList(
        "iron_trapdoor", "white_candle"
    ));

    // Non-solid / special blocks explicitly allowed for mapart parity with Rebane
    static final Set<String> EXACT_ALLOWED_NON_SOLID = new HashSet<>(Arrays.asList(
        "white_candle", "iron_trapdoor", "brewing_stand", "beacon",
        "sculk_shrieker", "pointed_dripstone", "glow_lichen"
    ));

    // Special blocks marked supportBlockMandatory=true (Rebane parity)
    static final Set<String> EXACT_MANDATORY_SUPPORT = new HashSet<>(Arrays.asList(
        "white_candle", "glow_lichen", "pointed_dripstone",
        "iron_trapdoor", "brewing_stand", "beacon"
    ));

    // Preferred textures for non-full-cube blocks so picker icons stay crisp and readable
    static final Map<String, String> TEXTURE_PATH_OVERRIDES = new HashMap<>();
    static {
        TEXTURE_PATH_OVERRIDES.put("white_candle", "assets/minecraft/textures/item/white_candle.png");
        TEXTURE_PATH_OVERRIDES.put("brewing_stand", "assets/minecraft/textures/item/brewing_stand.png");
        TEXTURE_PATH_OVERRIDES.put("pointed_dripstone", "assets/minecraft/textures/block/pointed_dripstone_up_tip.png");
        TEXTURE_PATH_OVERRIDES.put("beacon", "assets/minecraft/textures/block/beacon.png");
    }

    // Blocks that cannot or should not be used in survival maparts
    static final Set<String> EXACT_EXCLUDED = new HashSet<>(Arrays.asList(
        "air", "cave_air", "void_air", "barrier", "light", "bedrock",
        "command_block", "chain_command_block", "repeating_command_block",
        "structure_block", "structure_void", "jigsaw",
        "spawner", "trial_spawner", "vault",
        "end_portal", "end_portal_frame", "end_gateway", "nether_portal",
        "piston_head", "moving_piston", "fire", "soul_fire", "bubble_column",
        "water", "lava", "reinforced_deepslate", "budding_amethyst",
        "petrified_oak_slab", "frosted_ice", "dragon_egg", "heavy_core",
        "frogspawn", "cake", "lever", "tripwire", "tripwire_hook",
        "redstone_wire", "repeater", "comparator", "bell",
        "cauldron", "water_cauldron", "lava_cauldron", "powder_snow_cauldron",
        "hopper", "enchanting_table", "ender_chest", "chest", "trapped_chest",
        "anvil", "chipped_anvil", "damaged_anvil", "grindstone", "lectern",
        "stonecutter", "conduit", "end_rod", "lightning_rod",
        "flower_pot", "campfire", "soul_campfire", "turtle_egg", "sniffer_egg",
        "sea_pickle", "scaffolding", "ladder",
        "amethyst_cluster", "decorated_pot", "rail", "powered_rail",
        "detector_rail", "activator_rail", "vine", "sculk_vein",
        "resin_clump", "lily_pad", "short_grass", "tall_grass", "seagrass",
        "tall_seagrass", "kelp", "kelp_plant", "bamboo", "bamboo_sapling",
        "sugar_cane", "cactus", "wheat", "carrots", "potatoes", "beetroots",
        "nether_wart", "cocoa", "chorus_plant", "chorus_flower",
        "crimson_roots", "warped_roots", "crimson_fungus", "warped_fungus",
        "red_mushroom", "brown_mushroom", "hanging_roots", "spore_blossom",
        "small_dripleaf", "pink_petals", "wildflowers", "leaf_litter",
        "firefly_bush", "cactus_flower", "open_eyeblossom", "closed_eyeblossom",
        "pale_hanging_moss", "sculk_sensor", "calibrated_sculk_sensor",
        "farmland", "dirt_path", "powder_snow",
        "fern", "large_fern", "dead_bush", "sweet_berry_bush", "wither_rose",
        "dandelion", "poppy", "blue_orchid", "allium", "azure_bluet",
        "red_tulip", "orange_tulip", "white_tulip", "pink_tulip",
        "oxeye_daisy", "cornflower", "lily_of_the_valley", "sunflower",
        "lilac", "rose_bush", "peony", "torchflower", "torchflower_crop",
        "pitcher_plant", "pitcher_crop", "azalea", "flowering_azalea",
        "short_dry_grass", "tall_dry_grass", "bush", "dragon_head",
        "dragon_wall_head", "piglin_head", "piglin_wall_head",
        "dried_ghast", "test_block", "test_instance_block",
        "copper_chest", "exposed_copper_chest", "weathered_copper_chest",
        "oxidized_copper_chest", "waxed_copper_chest", "waxed_exposed_copper_chest",
        "waxed_weathered_copper_chest", "waxed_oxidized_copper_chest",
        "melon_stem", "pumpkin_stem", "big_dripleaf_stem",
        "lantern", "soul_lantern"
    ));

    static final String[] EXCLUDED_PREFIXES = {
        "infested_", "potted_", "suspicious_", "attached_", "weeping_vines",
        "twisting_vines", "cave_vines", "big_dripleaf", "test_", "debug_"
    };

    static final String[] EXCLUDED_SUFFIXES = {
        "_door", "_trapdoor", "_bed", "_banner", "_sign", "_head", "_skull",
        "_candle", "_candle_cake", "_sapling", "_crop", "_torch",
        "_copper_lantern", "_button", "_fence", "_fence_gate", "_stairs", "_wall",
        "_pane", "_bars", "_chain", "_coral", "_coral_fan", "_amethyst_bud",
        "_shulker_box", "_shelf", "_copper_golem_statue", "_golem_statue",
        "_grate"
    };

    // Blocks that definitely need a tint applied to their grayscale top texture
    static final Map<String, Integer> TEXTURE_TINT_OVERRIDES = new HashMap<>();
    static {
        TEXTURE_TINT_OVERRIDES.put("grass_block", 0x79C05A);
        TEXTURE_TINT_OVERRIDES.put("oak_leaves", 0x59AE30);
        TEXTURE_TINT_OVERRIDES.put("spruce_leaves", 0x619961);
        TEXTURE_TINT_OVERRIDES.put("birch_leaves", 0x80A755);
        TEXTURE_TINT_OVERRIDES.put("jungle_leaves", 0x59AE30);
        TEXTURE_TINT_OVERRIDES.put("acacia_leaves", 0x59AE30);
        TEXTURE_TINT_OVERRIDES.put("dark_oak_leaves", 0x59AE30);
        TEXTURE_TINT_OVERRIDES.put("mangrove_leaves", 0x8DB127);
        TEXTURE_TINT_OVERRIDES.put("pale_oak_leaves", 0x878D82);
    }

    static boolean isExcluded(String id) {
        if (EXACT_ALLOWED.contains(id)) return false;
        if (EXACT_EXCLUDED.contains(id)) return true;
        if (id.contains("shulker_box")) return true;
        if (id.contains("wall_torch") || id.contains("wall_sign") || id.contains("wall_banner") || id.contains("wall_head") || id.contains("wall_skull")) return true;
        if (id.contains("copper_grate")) return true;
        for (String p : EXCLUDED_PREFIXES) {
            if (id.startsWith(p)) return true;
        }
        for (String s : EXCLUDED_SUFFIXES) {
            if (id.endsWith(s)) return true;
        }
        return false;
    }

    static int blockPriority(String id) {
        // Lower score = shown earlier / default representative block
        if (id.endsWith("_wool")) return 10;
        if (id.endsWith("_carpet") || id.equals("moss_carpet") || id.equals("pale_moss_carpet")) return 15;
        if (id.endsWith("_concrete")) return 20;
        if (id.endsWith("_terracotta") && !id.endsWith("_glazed_terracotta")) return 25;
        if (id.equals("terracotta")) return 24;
        if (id.endsWith("_planks")) return 30;
        if (id.equals("grass_block") || id.equals("sand") || id.equals("cobweb") || id.equals("ice") || id.equals("packed_ice")
            || id.equals("cobblestone") || id.equals("stone") || id.equals("snow_block") || id.equals("clay")
            || id.equals("dirt") || id.equals("oak_log") || id.equals("quartz_block") || id.equals("netherrack")
            || id.equals("deepslate") || id.equals("tuff") || id.equals("obsidian") || id.equals("gold_block")
            || id.equals("diamond_block") || id.equals("iron_block") || id.equals("lapis_block") || id.equals("emerald_block")
            || id.equals("prismarine") || id.equals("crimson_nylium") || id.equals("warped_nylium")
            || id.equals("copper_block") || id.equals("exposed_copper") || id.equals("weathered_copper")
            || id.equals("oxidized_copper") || id.equals("raw_iron_block") || id.equals("resin_block")
            || id.equals("pale_oak_planks") || id.equals("pale_moss_block")) return 18;
        if (id.endsWith("_concrete_powder")) return 35;
        if (id.endsWith("_slab")) return 40;
        if (id.endsWith("_log") || id.endsWith("_wood") || id.endsWith("_stem") || id.endsWith("_hyphae")) return 45;
        if (id.endsWith("_leaves")) return 50;
        if (id.endsWith("_pressure_plate")) return 55;
        if (EXACT_ALLOWED_NON_SOLID.contains(id)) return 55;
        if (id.endsWith("_horizontal")) return 52;
        if (id.endsWith("_glazed_terracotta")) return 60;
        if (id.endsWith("_ore") || id.contains("_ore")) return 80;
        if (id.startsWith("waxed_")) return 70;
        return 50;
    }

    static class BlockEntry {
        String id;
        String mcId; // optional: set when palette id differs from Minecraft block id (e.g. horizontal logs)
        String nameEn;
        String nameRu;
        int mapColorId;
        boolean supportBlockMandatory;
        boolean flammable;
        Map<String, String> nbtArgs = new LinkedHashMap<>();
        String textureOverride;
        int atlasX;
        int atlasY;
        int priority;
    }

    static class ColorGroupInfo {
        int id;
        String key;
        int baseColor;
        int[] dark;
        int[] normal;
        int[] light;
        int[] lowest;
        List<BlockEntry> blocks = new ArrayList<>();
    }

    public static void main(String[] args) throws Exception {
        if (args.length < 4) {
            System.err.println("Usage: ExtractMcPalette <jarPath> <ruJsonPath> <outJsonPath> <outAtlasPath> [outIconsDir]");
            System.exit(1);
        }
        Path jarPath = Paths.get(args[0]);
        Path ruJsonPath = Paths.get(args[1]);
        Path outJsonPath = Paths.get(args[2]);
        Path outAtlasPath = Paths.get(args[3]);
        Path outIconsDir = args.length >= 5 ? Paths.get(args[4]) : null;

        // 1. Bootstrap Minecraft registry
        Class<?> sharedConstantsClass = Class.forName("net.minecraft.SharedConstants");
        sharedConstantsClass.getMethod("tryDetectVersion").invoke(null);
        Class<?> bootstrapClass = Class.forName("net.minecraft.server.Bootstrap");
        bootstrapClass.getMethod("bootStrap").invoke(null);

        // 2. Inspect MapColor static fields
        Class<?> mapColorClass = Class.forName("net.minecraft.world.level.material.MapColor");
        Field idField = mapColorClass.getField("id");
        Field colField = mapColorClass.getField("col");
        Map<Integer, String> mapColorNames = new LinkedHashMap<>();
        Map<Integer, Integer> mapColorCols = new LinkedHashMap<>();
        Map<Integer, Object> mapColorObjs = new LinkedHashMap<>();

        for (Field f : mapColorClass.getDeclaredFields()) {
            if (Modifier.isStatic(f.getModifiers()) && f.getType().equals(mapColorClass)) {
                f.setAccessible(true);
                Object mcObj = f.get(null);
                if (mcObj != null) {
                    int mcId = idField.getInt(mcObj);
                    int mcCol = colField.getInt(mcObj);
                    if (mcId > 0 && !mapColorNames.containsKey(mcId)) {
                        mapColorNames.put(mcId, f.getName());
                        mapColorCols.put(mcId, mcCol);
                        mapColorObjs.put(mcId, mcObj);
                    }
                }
            }
        }

        // Verify shade calculation via MapColor$Brightness
        Class<?> brightnessClass = Class.forName("net.minecraft.world.level.material.MapColor$Brightness");
        Object brLow = Enum.valueOf((Class<Enum>) brightnessClass, "LOW");
        Object brNormal = Enum.valueOf((Class<Enum>) brightnessClass, "NORMAL");
        Object brHigh = Enum.valueOf((Class<Enum>) brightnessClass, "HIGH");
        Object brLowest = Enum.valueOf((Class<Enum>) brightnessClass, "LOWEST");

        Method calcColorMethod = null;
        for (Method m : mapColorClass.getMethods()) {
            if ((m.getName().equals("calculateARGBColor") || m.getName().equals("calculateRGBColor"))
                && m.getParameterCount() == 1 && m.getParameterTypes()[0].equals(brightnessClass)) {
                calcColorMethod = m;
                break;
            }
        }

        Map<Integer, ColorGroupInfo> groups = new TreeMap<>();
        for (Map.Entry<Integer, String> e : mapColorNames.entrySet()) {
            int mcId = e.getKey();
            int baseCol = mapColorCols.get(mcId);
            Object mcObj = mapColorObjs.get(mcId);
            ColorGroupInfo info = new ColorGroupInfo();
            info.id = mcId;
            info.key = e.getValue();
            info.baseColor = baseCol;
            if (calcColorMethod != null) {
                boolean isArgb = calcColorMethod.getName().equals("calculateARGBColor");
                info.dark = unpackColor((Integer) calcColorMethod.invoke(mcObj, brLow), isArgb);
                info.normal = unpackColor((Integer) calcColorMethod.invoke(mcObj, brNormal), isArgb);
                info.light = unpackColor((Integer) calcColorMethod.invoke(mcObj, brHigh), isArgb);
                info.lowest = unpackColor((Integer) calcColorMethod.invoke(mcObj, brLowest), isArgb);
            } else {
                info.dark = shadeRgb(baseCol, 180);
                info.normal = shadeRgb(baseCol, 220);
                info.light = shadeRgb(baseCol, 255);
                info.lowest = shadeRgb(baseCol, 135);
            }
            groups.put(mcId, info);
        }

        // 3. Load lang files
        Map<String, String> enLang = new HashMap<>();
        Map<String, String> ruLang = new HashMap<>();
        try (ZipFile jarZip = new ZipFile(jarPath.toFile())) {
            ZipEntry enEntry = jarZip.getEntry("assets/minecraft/lang/en_us.json");
            if (enEntry != null) {
                enLang = parseFlatJsonStrings(readZipEntryUtf8(jarZip, enEntry));
            }
        }
        if (Files.exists(ruJsonPath)) {
            ruLang = parseFlatJsonStrings(Files.readString(ruJsonPath, StandardCharsets.UTF_8));
        }

        // 4. Iterate BuiltInRegistries.BLOCK
        Class<?> registriesClass = Class.forName("net.minecraft.core.registries.BuiltInRegistries");
        Object blockRegistry = registriesClass.getField("BLOCK").get(null);
        Method getKeyMethod = blockRegistry.getClass().getMethod("getKey", Object.class);

        Class<?> blockClass = Class.forName("net.minecraft.world.level.block.Block");
        Method defaultBlockStateMethod = blockClass.getMethod("defaultBlockState");

        Class<?> fallingBlockClass = Class.forName("net.minecraft.world.level.block.FallingBlock");
        Class<?> leavesBlockClass = Class.forName("net.minecraft.world.level.block.LeavesBlock");
        Class<?> carpetBlockClass = Class.forName("net.minecraft.world.level.block.CarpetBlock");
        Class<?> pressurePlateClass = Class.forName("net.minecraft.world.level.block.BasePressurePlateBlock");
        Class<?> snowLayerClass = Class.forName("net.minecraft.world.level.block.SnowLayerBlock");
        Class<?> fireBlockClass = Class.forName("net.minecraft.world.level.block.FireBlock");
        Class<?> blocksClass = Class.forName("net.minecraft.world.level.block.Blocks");
        Object fireBlock = blocksClass.getField("FIRE").get(null);
        Method getBurnOddsMethod = null;
        for (Method m : fireBlockClass.getDeclaredMethods()) {
            if (m.getName().equals("getBurnOdds") && m.getParameterCount() == 1) {
                m.setAccessible(true);
                getBurnOddsMethod = m;
                break;
            }
        }

        Method defaultMapColorMethod = blockClass.getMethod("defaultMapColor");
        Class<?> rotatedPillarClass = Class.forName("net.minecraft.world.level.block.RotatedPillarBlock");
        Object pillarAxisProp = rotatedPillarClass.getField("AXIS").get(null);
        Class<?> directionAxisClass = Class.forName("net.minecraft.core.Direction$Axis");
        Object axisX = Enum.valueOf((Class<Enum>) directionAxisClass, "X");
        Class<?> propertyClass = Class.forName("net.minecraft.world.level.block.state.properties.Property");
        Class<?> blockStateBaseClass = Class.forName("net.minecraft.world.level.block.state.BlockBehaviour$BlockStateBase");
        Class<?> blockGetterClass = Class.forName("net.minecraft.world.level.BlockGetter");
        Class<?> emptyBlockGetterClass = Class.forName("net.minecraft.world.level.EmptyBlockGetter");
        Object emptyBlockGetter = Enum.valueOf((Class<Enum>) emptyBlockGetterClass, "INSTANCE");
        Class<?> blockPosClass = Class.forName("net.minecraft.core.BlockPos");
        Object zeroBlockPos = blockPosClass.getField("ZERO").get(null);
        Method stateGetMapColorMethod = blockStateBaseClass.getMethod("getMapColor", blockGetterClass, blockPosClass);
        Method stateSetValueMethod = Class.forName("net.minecraft.world.level.block.state.StateHolder")
            .getMethod("setValue", propertyClass, Comparable.class);

        List<BlockEntry> allIncludedBlocks = new ArrayList<>();
        int skippedCount = 0;

        for (Object blockObj : (Iterable<?>) blockRegistry) {
            Object keyObj = getKeyMethod.invoke(blockRegistry, blockObj);
            String fullId = keyObj.toString();
            String id = fullId.startsWith("minecraft:") ? fullId.substring("minecraft:".length()) : fullId;

            if (isExcluded(id)) {
                skippedCount++;
                continue;
            }

            Object mapColorObj = defaultMapColorMethod.invoke(blockObj);
            int mcId = idField.getInt(mapColorObj);
            if (mcId <= 0 || !groups.containsKey(mcId)) {
                skippedCount++;
                continue;
            }

            Object stateObj = defaultBlockStateMethod.invoke(blockObj);
            boolean isFalling = fallingBlockClass.isInstance(blockObj);
            boolean isCarpet = carpetBlockClass.isInstance(blockObj) || id.endsWith("_carpet");
            boolean isPressurePlate = pressurePlateClass.isInstance(blockObj);
            boolean isSnowLayer = snowLayerClass.isInstance(blockObj);
            boolean isLeaves = leavesBlockClass.isInstance(blockObj);

            // Check if block is solid full cube or explicitly allowed thin mapart block (carpets, slabs, pressure plates, snow, cobweb)
            boolean isCollisionFull = false;
            try {
                Method isSolidRender = stateObj.getClass().getMethod("isSolidRender");
                isCollisionFull = (Boolean) isSolidRender.invoke(stateObj);
            } catch (Exception ignored) {
                try {
                    Method canOcclude = stateObj.getClass().getMethod("canOcclude");
                    isCollisionFull = (Boolean) canOcclude.invoke(stateObj);
                } catch (Exception ignored2) {
                    isCollisionFull = true;
                }
            }

            boolean explicitlyAllowedNonSolid = isCarpet || isPressurePlate || isSnowLayer || isLeaves
                || id.endsWith("_slab") || id.equals("cobweb") || id.equals("ice") || id.equals("slime_block")
                || id.equals("honey_block") || id.equals("tinted_glass") || id.equals("spawner")
                || id.endsWith("_glass") || id.equals("mangrove_roots")
                || EXACT_ALLOWED_NON_SOLID.contains(id);

            if (!isCollisionFull && !explicitlyAllowedNonSolid) {
                skippedCount++;
                continue;
            }

            boolean flammable = false;
            if (getBurnOddsMethod != null) {
                try {
                    flammable = ((Integer) getBurnOddsMethod.invoke(fireBlock, stateObj)) > 0;
                } catch (Exception ignored) {}
            }

            BlockEntry entry = new BlockEntry();
            entry.id = id;
            entry.mapColorId = mcId;
            entry.nameEn = enLang.getOrDefault("block.minecraft." + id, prettifyId(id));
            entry.nameRu = ruLang.getOrDefault("block.minecraft." + id, entry.nameEn);
            entry.supportBlockMandatory = isFalling || isCarpet || isPressurePlate || isSnowLayer
                || EXACT_MANDATORY_SUPPORT.contains(id);
            entry.flammable = flammable;
            entry.priority = blockPriority(id);
            entry.textureOverride = TEXTURE_PATH_OVERRIDES.get(id);
            if (isLeaves) {
                entry.nbtArgs.put("persistent", "true");
            }
            if (id.endsWith("_slab")) {
                entry.nbtArgs.put("type", "bottom");
            }
            if (id.equals("iron_trapdoor")) {
                entry.nbtArgs.put("half", "bottom");
            } else if (id.equals("glow_lichen")) {
                entry.nbtArgs.put("down", "true");
            } else if (id.equals("pointed_dripstone")) {
                entry.nbtArgs.put("vertical_direction", "up");
                entry.nbtArgs.put("thickness", "tip");
            }

            groups.get(mcId).blocks.add(entry);
            allIncludedBlocks.add(entry);

            // Check horizontal (axis=x) variant for logs and bamboo_block whose bark exposes a different MapColor
            if (rotatedPillarClass.isInstance(blockObj) && (id.endsWith("_log") || id.equals("bamboo_block"))) {
                try {
                    Object horizState = stateSetValueMethod.invoke(stateObj, pillarAxisProp, axisX);
                    Object horizMapColorObj = stateGetMapColorMethod.invoke(horizState, emptyBlockGetter, zeroBlockPos);
                    int horizMcId = idField.getInt(horizMapColorObj);
                    if (horizMcId > 0 && horizMcId != mcId && groups.containsKey(horizMcId)) {
                        BlockEntry horizEntry = new BlockEntry();
                        horizEntry.id = id + "_horizontal";
                        horizEntry.mcId = id;
                        horizEntry.mapColorId = horizMcId;
                        horizEntry.nameEn = entry.nameEn + " (Horizontal)";
                        horizEntry.nameRu = entry.nameRu + " (гориз.)";
                        horizEntry.supportBlockMandatory = false;
                        horizEntry.flammable = flammable;
                        horizEntry.priority = blockPriority(horizEntry.id);
                        horizEntry.nbtArgs.put("axis", "x");
                        horizEntry.textureOverride = "assets/minecraft/textures/block/" + id + ".png";
                        groups.get(horizMcId).blocks.add(horizEntry);
                        allIncludedBlocks.add(horizEntry);
                    }
                } catch (Exception ignored) {}
            }
        }

        // Remove color groups that ended up empty (e.g. WATER if only water block uses it)
        groups.entrySet().removeIf(e -> e.getValue().blocks.isEmpty());

        // Sort blocks within each color group
        allIncludedBlocks.clear();
        for (ColorGroupInfo g : groups.values()) {
            g.blocks.sort(Comparator.comparingInt((BlockEntry b) -> b.priority).thenComparing(b -> b.id));
            allIncludedBlocks.addAll(g.blocks);
        }

        // 5. Extract 16x16 top-face textures into atlas PNG
        int totalBlocks = allIncludedBlocks.size();
        int atlasRows = (totalBlocks + ATLAS_COLS - 1) / ATLAS_COLS;
        BufferedImage atlas = new BufferedImage(ATLAS_COLS * TILE_SIZE, Math.max(1, atlasRows) * TILE_SIZE, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g2d = atlas.createGraphics();

        try (ZipFile jarZip = new ZipFile(jarPath.toFile())) {
            Map<String, String> modelCache = new HashMap<>();
            int idx = 0;
            for (BlockEntry b : allIncludedBlocks) {
                int col = idx % ATLAS_COLS;
                int row = idx / ATLAS_COLS;
                b.atlasX = col;
                b.atlasY = row;

                ColorGroupInfo group = groups.get(b.mapColorId);
                BufferedImage tile = resolveBlockTexture(jarZip, modelCache, b.mcId != null ? b.mcId : b.id, b.textureOverride, group.normal);
                g2d.drawImage(tile, col * TILE_SIZE, row * TILE_SIZE, TILE_SIZE, TILE_SIZE, null);
                idx++;
            }
        }
        g2d.dispose();

        Files.createDirectories(outAtlasPath.getParent());
        ImageIO.write(atlas, "PNG", outAtlasPath.toFile());

        // 6. Generate PWA PNG icons if requested
        if (outIconsDir != null) {
            Files.createDirectories(outIconsDir);
            writePwaIcon(outIconsDir.resolve("icon-192.png"), 192, false);
            writePwaIcon(outIconsDir.resolve("icon-512.png"), 512, false);
            writePwaIcon(outIconsDir.resolve("maskable-512.png"), 512, true);
        }

        // 7. Emit palette.generated.json
        StringBuilder sb = new StringBuilder();
        sb.append("{\n");
        sb.append("  \"mcVersion\": \"26.4.1\",\n");
        sb.append("  \"dataVersion\": 5141,\n");
        sb.append("  \"atlas\": { \"path\": \"textures/blocks-atlas.png\", \"tileSize\": ").append(TILE_SIZE)
          .append(", \"cols\": ").append(ATLAS_COLS).append(", \"rows\": ").append(atlasRows).append(" },\n");
        sb.append("  \"colorGroups\": [\n");
        int gIdx = 0;
        for (ColorGroupInfo g : groups.values()) {
            sb.append("    {\n");
            sb.append("      \"id\": ").append(g.id).append(",\n");
            sb.append("      \"key\": \"").append(escapeJson(g.key)).append("\",\n");
            sb.append("      \"nameEn\": \"").append(escapeJson(prettifyColorKey(g.key))).append("\",\n");
            sb.append("      \"nameRu\": \"").append(escapeJson(translateColorKeyRu(g.key))).append("\",\n");
            sb.append("      \"tones\": {\n");
            sb.append("        \"dark\": [").append(g.dark[0]).append(", ").append(g.dark[1]).append(", ").append(g.dark[2]).append("],\n");
            sb.append("        \"normal\": [").append(g.normal[0]).append(", ").append(g.normal[1]).append(", ").append(g.normal[2]).append("],\n");
            sb.append("        \"light\": [").append(g.light[0]).append(", ").append(g.light[1]).append(", ").append(g.light[2]).append("]\n");
            sb.append("      },\n");
            sb.append("      \"blocks\": [\n");
            for (int i = 0; i < g.blocks.size(); i++) {
                BlockEntry b = g.blocks.get(i);
                sb.append("        { \"id\": \"").append(escapeJson(b.id)).append("\"");
                if (b.mcId != null) {
                    sb.append(", \"mcId\": \"").append(escapeJson(b.mcId)).append("\"");
                }
                sb.append(", \"nameEn\": \"").append(escapeJson(b.nameEn))
                  .append("\", \"nameRu\": \"").append(escapeJson(b.nameRu))
                  .append("\", \"supportBlockMandatory\": ").append(b.supportBlockMandatory)
                  .append(", \"flammable\": ").append(b.flammable)
                  .append(", \"atlas\": [").append(b.atlasX).append(", ").append(b.atlasY).append("]");
                if (!b.nbtArgs.isEmpty()) {
                    sb.append(", \"nbtProps\": { ");
                    int pIdx = 0;
                    for (Map.Entry<String, String> pe : b.nbtArgs.entrySet()) {
                        if (pIdx++ > 0) sb.append(", ");
                        sb.append("\"").append(escapeJson(pe.getKey())).append("\": \"").append(escapeJson(pe.getValue())).append("\"");
                    }
                    sb.append(" }");
                }
                sb.append(" }").append(i + 1 < g.blocks.size() ? "," : "").append("\n");
            }
            sb.append("      ]\n");
            sb.append("    }").append(++gIdx < groups.size() ? "," : "").append("\n");
        }
        sb.append("  ]\n");
        sb.append("}\n");

        Files.createDirectories(outJsonPath.getParent());
        Files.writeString(outJsonPath, sb.toString(), StandardCharsets.UTF_8);

        System.out.printf("Extracted %d color groups, %d blocks (skipped %d), atlas %dx%d%n",
            groups.size(), totalBlocks, skippedCount, ATLAS_COLS * TILE_SIZE, atlasRows * TILE_SIZE);
    }

    static int[] unpackColor(int packed, boolean isArgb) {
        // Note: calculateARGBColor returns 0xAARRGGBB, calculateRGBColor (older MC) returned 0xAABBGGRR
        if (isArgb) {
            return new int[] { (packed >> 16) & 0xFF, (packed >> 8) & 0xFF, packed & 0xFF };
        } else {
            return new int[] { packed & 0xFF, (packed >> 8) & 0xFF, (packed >> 16) & 0xFF };
        }
    }

    static int[] shadeRgb(int baseCol, int mult) {
        int r = ((baseCol >> 16) & 0xFF) * mult / 255;
        int g = ((baseCol >> 8) & 0xFF) * mult / 255;
        int b = (baseCol & 0xFF) * mult / 255;
        return new int[] { r, g, b };
    }

    static BufferedImage resolveBlockTexture(ZipFile jarZip, Map<String, String> modelCache, String blockId, String textureOverride, int[] fallbackRgb) {
        String texRef = textureOverride == null
            ? resolveTopTextureFromModel(jarZip, modelCache, "minecraft:block/" + blockId, 0)
            : null;
        // Fallback guesses if model didn't resolve cleanly
        List<String> candidates = new ArrayList<>();
        if (textureOverride != null) candidates.add(textureOverride);
        if (texRef != null) candidates.add(normalizeTexPath(texRef));
        candidates.add("assets/minecraft/textures/block/" + blockId + "_top.png");
        candidates.add("assets/minecraft/textures/block/" + blockId + ".png");
        if (blockId.endsWith("_carpet")) {
            String base = blockId.substring(0, blockId.length() - "_carpet".length());
            candidates.add("assets/minecraft/textures/block/" + base + "_wool.png");
            candidates.add("assets/minecraft/textures/block/" + base + "_block.png");
        }
        if (blockId.endsWith("_slab")) {
            String base = blockId.substring(0, blockId.length() - "_slab".length());
            candidates.add("assets/minecraft/textures/block/" + base + "_planks.png");
            candidates.add("assets/minecraft/textures/block/" + base + "_top.png");
            candidates.add("assets/minecraft/textures/block/" + base + "s.png");
            candidates.add("assets/minecraft/textures/block/" + base + ".png");
        }
        if (blockId.endsWith("_pressure_plate")) {
            String base = blockId.substring(0, blockId.length() - "_pressure_plate".length());
            candidates.add("assets/minecraft/textures/block/" + base + "_planks.png");
            candidates.add("assets/minecraft/textures/block/" + base + "_block.png");
            candidates.add("assets/minecraft/textures/block/" + base + ".png");
        }
        if (blockId.startsWith("waxed_")) {
            String unwaxed = blockId.substring("waxed_".length());
            String unwaxedRef = resolveTopTextureFromModel(jarZip, modelCache, "minecraft:block/" + unwaxed, 0);
            if (unwaxedRef != null) candidates.add(normalizeTexPath(unwaxedRef));
            candidates.add("assets/minecraft/textures/block/" + unwaxed + ".png");
        }

        for (String path : candidates) {
            ZipEntry entry = jarZip.getEntry(path);
            if (entry != null) {
                try (InputStream is = jarZip.getInputStream(entry)) {
                    BufferedImage src = ImageIO.read(is);
                    if (src != null) {
                        int frameSize = Math.min(src.getWidth(), src.getHeight());
                        BufferedImage tile = new BufferedImage(TILE_SIZE, TILE_SIZE, BufferedImage.TYPE_INT_ARGB);
                        Graphics2D g = tile.createGraphics();
                        g.drawImage(src, 0, 0, TILE_SIZE, TILE_SIZE, 0, 0, frameSize, frameSize, null);
                        g.dispose();

                        Integer tint = TEXTURE_TINT_OVERRIDES.get(blockId);
                        if (tint != null) {
                            applyTint(tile, tint);
                        }
                        return tile;
                    }
                } catch (Exception ignored) {}
            }
        }

        // Solid color fallback tile with subtle bevel
        BufferedImage solid = new BufferedImage(TILE_SIZE, TILE_SIZE, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = solid.createGraphics();
        g.setColor(new Color(fallbackRgb[0], fallbackRgb[1], fallbackRgb[2]));
        g.fillRect(0, 0, TILE_SIZE, TILE_SIZE);
        g.setColor(new Color(255, 255, 255, 45));
        g.drawLine(0, 0, TILE_SIZE - 1, 0);
        g.drawLine(0, 0, 0, TILE_SIZE - 1);
        g.setColor(new Color(0, 0, 0, 50));
        g.drawLine(0, TILE_SIZE - 1, TILE_SIZE - 1, TILE_SIZE - 1);
        g.drawLine(TILE_SIZE - 1, 0, TILE_SIZE - 1, TILE_SIZE - 1);
        g.dispose();
        return solid;
    }

    static void applyTint(BufferedImage img, int rgbTint) {
        int tr = (rgbTint >> 16) & 0xFF;
        int tg = (rgbTint >> 8) & 0xFF;
        int tb = rgbTint & 0xFF;
        for (int y = 0; y < img.getHeight(); y++) {
            for (int x = 0; x < img.getWidth(); x++) {
                int argb = img.getRGB(x, y);
                int a = (argb >>> 24) & 0xFF;
                if (a == 0) continue;
                int r = (((argb >> 16) & 0xFF) * tr) / 255;
                int g = (((argb >> 8) & 0xFF) * tg) / 255;
                int b = ((argb & 0xFF) * tb) / 255;
                img.setRGB(x, y, (a << 24) | (r << 16) | (g << 8) | b);
            }
        }
    }

    static String normalizeTexPath(String ref) {
        String clean = ref.startsWith("minecraft:") ? ref.substring("minecraft:".length()) : ref;
        if (!clean.startsWith("assets/")) {
            clean = "assets/minecraft/textures/" + clean;
        }
        if (!clean.endsWith(".png")) {
            clean += ".png";
        }
        return clean;
    }

    static String resolveTopTextureFromModel(ZipFile jarZip, Map<String, String> cache, String modelRef, int depth) {
        if (depth > 6 || modelRef == null) return null;
        String clean = modelRef.startsWith("minecraft:") ? modelRef.substring("minecraft:".length()) : modelRef;
        String path = "assets/minecraft/models/" + clean + ".json";
        String json = cache.computeIfAbsent(path, p -> {
            ZipEntry e = jarZip.getEntry(p);
            if (e == null) return "";
            try { return readZipEntryUtf8(jarZip, e); } catch (Exception ex) { return ""; }
        });
        if (json.isEmpty()) return null;

        Map<String, String> textures = extractTexturesBlock(json);
        String[] prefKeys = { "top", "up", "end", "all", "wool", "carpet", "texture", "pattern", "side", "front", "particle" };
        for (String k : prefKeys) {
            String val = textures.get(k);
            if (val != null && !val.startsWith("#")) {
                return val;
            }
        }
        // Try resolving #references inside same textures map
        for (String k : prefKeys) {
            String val = textures.get(k);
            if (val != null && val.startsWith("#")) {
                String deref = textures.get(val.substring(1));
                if (deref != null && !deref.startsWith("#")) return deref;
            }
        }
        // Fallback to any non-reference texture entry
        for (String val : textures.values()) {
            if (!val.startsWith("#")) return val;
        }
        // Follow parent model
        Matcher pm = Pattern.compile("\"parent\"\\s*:\\s*\"([^\"]+)\"").matcher(json);
        if (pm.find()) {
            return resolveTopTextureFromModel(jarZip, cache, pm.group(1), depth + 1);
        }
        return null;
    }

    static Map<String, String> extractTexturesBlock(String json) {
        Map<String, String> result = new LinkedHashMap<>();
        int idx = json.indexOf("\"textures\"");
        if (idx < 0) return result;
        int open = json.indexOf('{', idx);
        if (open < 0) return result;
        int close = json.indexOf('}', open);
        if (close < 0) return result;
        String body = json.substring(open + 1, close);
        Matcher m = Pattern.compile("\"([^\"]+)\"\\s*:\\s*\"([^\"]+)\"").matcher(body);
        while (m.find()) {
            result.put(m.group(1), m.group(2));
        }
        return result;
    }

    static String readZipEntryUtf8(ZipFile zip, ZipEntry entry) throws IOException {
        try (InputStream is = zip.getInputStream(entry)) {
            return new String(is.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    static Map<String, String> parseFlatJsonStrings(String json) {
        Map<String, String> map = new HashMap<>();
        Matcher m = Pattern.compile("\"((?:[^\"\\\\]|\\\\.)*)\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"").matcher(json);
        while (m.find()) {
            map.put(unescapeJson(m.group(1)), unescapeJson(m.group(2)));
        }
        return map;
    }

    static String unescapeJson(String s) {
        if (!s.contains("\\")) return s;
        StringBuilder out = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\' && i + 1 < s.length()) {
                char n = s.charAt(++i);
                switch (n) {
                    case '"': out.append('"'); break;
                    case '\\': out.append('\\'); break;
                    case 'n': out.append('\n'); break;
                    case 'r': out.append('\r'); break;
                    case 't': out.append('\t'); break;
                    case 'u':
                        if (i + 4 < s.length()) {
                            out.append((char) Integer.parseInt(s.substring(i + 1, i + 5), 16));
                            i += 4;
                        }
                        break;
                    default: out.append(n); break;
                }
            } else {
                out.append(c);
            }
        }
        return out.toString();
    }

    static String escapeJson(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n").replace("\r", "\\r");
    }

    static String prettifyId(String id) {
        String[] parts = id.split("_");
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < parts.length; i++) {
            if (i > 0) sb.append(' ');
            if (!parts[i].isEmpty()) {
                sb.append(Character.toUpperCase(parts[i].charAt(0))).append(parts[i].substring(1));
            }
        }
        return sb.toString();
    }

    static String prettifyColorKey(String key) {
        return prettifyId(key.toLowerCase(Locale.ROOT));
    }

    static String translateColorKeyRu(String key) {
        Map<String, String> ru = new HashMap<>();
        ru.put("GRASS", "Трава");
        ru.put("SAND", "Песок");
        ru.put("WOOL", "Шерсть / Паутина");
        ru.put("FIRE", "Огонь / Красный");
        ru.put("ICE", "Лёд");
        ru.put("METAL", "Металл");
        ru.put("PLANT", "Листва");
        ru.put("SNOW", "Снег / Белый");
        ru.put("CLAY", "Глина");
        ru.put("DIRT", "Земля");
        ru.put("STONE", "Камень");
        ru.put("WATER", "Вода");
        ru.put("WOOD", "Дуб / Дерево");
        ru.put("QUARTZ", "Кварц");
        ru.put("COLOR_ORANGE", "Оранжевый");
        ru.put("COLOR_MAGENTA", "Пурпурный");
        ru.put("COLOR_LIGHT_BLUE", "Голубой");
        ru.put("COLOR_YELLOW", "Жёлтый");
        ru.put("COLOR_LIGHT_GREEN", "Лаймовый");
        ru.put("COLOR_PINK", "Розовый");
        ru.put("COLOR_GRAY", "Серый");
        ru.put("COLOR_LIGHT_GRAY", "Светло-серый");
        ru.put("COLOR_CYAN", "Бирюзовый");
        ru.put("COLOR_PURPLE", "Фиолетовый");
        ru.put("COLOR_BLUE", "Синий");
        ru.put("COLOR_BROWN", "Коричневый");
        ru.put("COLOR_GREEN", "Зелёный");
        ru.put("COLOR_RED", "Алый");
        ru.put("COLOR_BLACK", "Чёрный");
        ru.put("GOLD", "Золото");
        ru.put("DIAMOND", "Алмаз");
        ru.put("LAPIS", "Лазурит");
        ru.put("EMERALD", "Изумруд");
        ru.put("PODZOL", "Подзол");
        ru.put("NETHER", "Незер");
        ru.put("TERRACOTTA_WHITE", "Белая терракота");
        ru.put("TERRACOTTA_ORANGE", "Оранжевая терракота");
        ru.put("TERRACOTTA_MAGENTA", "Пурпурная терракота");
        ru.put("TERRACOTTA_LIGHT_BLUE", "Голубая терракота");
        ru.put("TERRACOTTA_YELLOW", "Жёлтая терракота");
        ru.put("TERRACOTTA_LIGHT_GREEN", "Лаймовая терракота");
        ru.put("TERRACOTTA_PINK", "Розовая терракота");
        ru.put("TERRACOTTA_GRAY", "Серая терракота");
        ru.put("TERRACOTTA_LIGHT_GRAY", "Светло-серая терракота");
        ru.put("TERRACOTTA_CYAN", "Бирюзовая терракота");
        ru.put("TERRACOTTA_PURPLE", "Фиолетовая терракота");
        ru.put("TERRACOTTA_BLUE", "Синяя терракота");
        ru.put("TERRACOTTA_BROWN", "Коричневая терракота");
        ru.put("TERRACOTTA_GREEN", "Зелёная терракота");
        ru.put("TERRACOTTA_RED", "Красная терракота");
        ru.put("TERRACOTTA_BLACK", "Чёрная терракота");
        ru.put("CRIMSON_NYLIUM", "Багровый нилий");
        ru.put("CRIMSON_STEM", "Багровый стебель");
        ru.put("CRIMSON_HYPHAE", "Багровые гифы");
        ru.put("WARPED_NYLIUM", "Искажённый нилий");
        ru.put("WARPED_STEM", "Искажённый стебель");
        ru.put("WARPED_HYPHAE", "Искажённые гифы");
        ru.put("WARPED_WART_BLOCK", "Искажённый нарост");
        ru.put("DEEPSLATE", "Глубинный сланец");
        ru.put("RAW_IRON", "Рудное железо");
        ru.put("GLOW_LICHEN", "Светящийся лишайник");
        return ru.getOrDefault(key, prettifyColorKey(key));
    }

    static void writePwaIcon(Path outPath, int size, boolean maskable) throws IOException {
        BufferedImage img = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);

        g.setColor(new Color(0x0F, 0x11, 0x17));
        if (maskable) {
            g.fillRect(0, 0, size, size);
        } else {
            int arc = (int) (size * 0.22);
            g.fillRoundRect(0, 0, size, size, arc, arc);
        }

        double pad = maskable ? size * 0.22 : size * 0.16;
        double gridSize = size - pad * 2;
        double gap = gridSize * 0.06;
        double cell = (gridSize - gap * 2) / 3.0;
        int cellArc = Math.max(4, (int) (cell * 0.16));

        int[] palette = {
            0x6D9930, 0xD5C98C, 0x3777C4,
            0x597D27, 0x6366F1, 0xE54D42,
            0x8F7748, 0xA7A7A7, 0xF7E9A3
        };
        for (int r = 0; r < 3; r++) {
            for (int c = 0; c < 3; c++) {
                int rgb = palette[r * 3 + c];
                g.setColor(new Color((rgb >> 16) & 0xFF, (rgb >> 8) & 0xFF, rgb & 0xFF));
                int x = (int) Math.round(pad + c * (cell + gap));
                int y = (int) Math.round(pad + r * (cell + gap));
                int w = (int) Math.round(cell);
                g.fillRoundRect(x, y, w, w, cellArc, cellArc);
            }
        }
        g.dispose();
        ImageIO.write(img, "PNG", outPath.toFile());
    }
}

<!-- written by .github/workflows/measure-fabricjs.yml; do not edit by hand -->
# what the jars in this repository can do, measured

against `fabricjs-15` on 2026-12-11T10:31:36Z

# measured against this build

names table: 52522 classes, 27353 instance methods, 122477 static methods
sidecar: 409257 marked call sites
build: 26.2 (https://github.com/kingjoeishere/Eaglercraft-26.2-Workspace@f73bff91f0f0840bc958c09ab536dbba1e146b2e)

## AppleSkin-mc1.12-1.0.14.jar
refused: no fabric.mod.json — this is a Forge 1.12 (mcmod.info) mod; tools/forgejs is the loader for that

## appleskin-fabric-mc26.2-3.0.10.jar
appleskin "AppleSkin" 3.0.10+mc26.2  [*]
entrypoints: squeek.appleskin.AppleSkinCommon, squeek.appleskin.AppleSkin
  not run on a client: modmenu=squeek.appleskin.gui.ModMenuIntegration, rei_client=squeek.appleskin.client.REITooltipPlugin
fabric api: fabric-api
classes: 98
symbols: minecraft 45, fabric 7, mixin 1, lwjgl 0, jdk 74, other 10  (973 references)
fabric api: 8 members named — 7 served, 1 pending, 0 refused, 0 not known
  served   net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking#registerGlobalReceiver (Lnet/minecraft/network/protocol/common/custom/CustomPacketPayload$Type;Lnet/fabricmc/fabric/api/client/networking/v1/ClientPlayNetworking$PlayPayloadHandler;)Z
  served   net.fabricmc.fabric.api.event.Event#invoker ()Ljava/lang/Object;
  served   net.fabricmc.fabric.api.event.Event#register (Ljava/lang/Object;)V
  served   net.fabricmc.fabric.api.event.EventFactory#createArrayBacked (Ljava/lang/Class;Ljava/util/function/Function;)Lnet/fabricmc/fabric/api/event/Event;
  served   net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry#clientboundPlay ()Lnet/fabricmc/fabric/api/networking/v1/PayloadTypeRegistry;
  served   net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking#send (Lnet/minecraft/server/level/ServerPlayer;Lnet/minecraft/network/protocol/common/custom/CustomPacketPayload;)V
  served   net.fabricmc.loader.api.FabricLoader#getInstance ()Lnet/fabricmc/loader/api/FabricLoader;
  pending  net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#END_LEVEL_TICK Lnet/fabricmc/fabric/api/event/Event;
           the server tick runs in the compiled client, but the wrapper that fires this event is not installed
mixins: 10 honourable, 0 out of reach
  ok   ServerPlayerMixin#onUpdate Inject @HEAD -> net.minecraft.server.level.ServerPlayer  [wraps at HEAD]
  ok   PlayerListMixin#onPlayerConnect Inject @TAIL -> net.minecraft.server.players.PlayerList  [wraps at TAIL]
  ok   HudMixin#renderFoodPre Inject @HEAD -> net.minecraft.client.gui.Hud  [wraps at HEAD]
  ok   HudMixin#renderFoodPost Inject @RETURN -> net.minecraft.client.gui.Hud  [wraps at RETURN]
  ok   HudMixin#renderHealthPost Inject @RETURN -> net.minecraft.client.gui.Hud  [wraps at RETURN]
  ok   MinecraftMixin#onTick Inject @HEAD -> net.minecraft.client.Minecraft  [wraps at HEAD]
  ok   ItemStackMixin#getTooltipFromItem Inject @RETURN -> net.minecraft.world.item.ItemStack  [wraps at RETURN]
  ok   ClientTooltipComponentMixin#AppleSkin_of Inject @HEAD -> net.minecraft.client.gui.screens.inventory.tooltip.ClientTooltipComponent  [wraps at HEAD]
  ok   ClientTooltipComponentMixin#AppleSkin_ofData Inject @HEAD -> net.minecraft.client.gui.screens.inventory.tooltip.ClientTooltipComponent  [wraps at HEAD]
  ok   JEIRenderHelperMixin#renderFoodPre Inject @HEAD -> mezz.jei.fabric.platform.RenderHelper  [wraps at HEAD]
unresolved: 17 classes, 31 methods, 3 fields
  class com.mrcrayfish.configured.api.ActionResult
  class com.mrcrayfish.configured.api.ConfigType
  class com.mrcrayfish.configured.api.IConfigEntry
  class com.mrcrayfish.configured.api.ModContext
  class me.shedaniel.autoconfig.AutoConfig
  class me.shedaniel.autoconfig.AutoConfigClient
  class me.shedaniel.rei.api.client.gui.widgets.Tooltip$Entry
  class me.shedaniel.rei.api.common.entry.type.VanillaEntryTypes
  method com.mrcrayfish.configured.api.ActionResult#fail (Lnet/minecraft/network/chat/Component;)Lcom/mrcrayfish/configured/api/ActionResult;
  method com.mrcrayfish.configured.api.ActionResult#success ()Lcom/mrcrayfish/configured/api/ActionResult;
  method com.mrcrayfish.configured.api.ModContext#modId ()Ljava/lang/String;
  method me.shedaniel.autoconfig.AutoConfig#register (Ljava/lang/Class;Lme/shedaniel/autoconfig/serializer/ConfigSerializer$Factory;)Lme/shedaniel/autoconfig/ConfigHolder;
  method me.shedaniel.autoconfig.AutoConfigClient#getConfigScreen (Ljava/lang/Class;Lnet/minecraft/client/gui/screens/Screen;)Ljava/util/function/Supplier;
  method net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking#registerGlobalReceiver (Lnet/minecraft/network/protocol/common/custom/CustomPacketPayload$Type;Lnet/fabricmc/fabric/api/client/networking/v1/ClientPlayNetworking$PlayPayloadHandler;)Z
  method net.fabricmc.fabric.api.event.Event#invoker ()Ljava/lang/Object;
  method net.fabricmc.fabric.api.event.EventFactory#createArrayBacked (Ljava/lang/Class;Ljava/util/function/Function;)Lnet/fabricmc/fabric/api/event/Event;
  field com.mrcrayfish.configured.api.ConfigType#CLIENT Lcom/mrcrayfish/configured/api/ConfigType;
  field me.shedaniel.rei.api.common.entry.type.VanillaEntryTypes#ITEM Lme/shedaniel/rei/api/common/entry/type/EntryType;
  field net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#END_LEVEL_TICK Lnet/fabricmc/fabric/api/event/Event;
verdict: unresolved

## fabric-api-0.161.0+26.2.jar
fabric-api "Fabric API" 0.161.0+26.2  [*]
entrypoints: (none)
nested jars: 44
minecraft: ~26.2-
classes: 0
symbols: minecraft 0, fabric 0, mixin 0, lwjgl 0, jdk 0, other 0  (0 references)
error: no main or client entrypoint: a mod with nothing to run is not loadable
verdict: refused

## particlerain-4.0.4+26.2-fabric.jar
particlerain "Particle Rain" 4.0.4  [client]
entrypoints: pigcart.particlerain.loaders.fabric.FabricEntrypoint
  not run on a client: modmenu=pigcart.particlerain.loaders.fabric.ModMenuEntrypoint
fabric api: fabric-api
minecraft: >=26.2 <26.3
classes: 117
symbols: minecraft 109, fabric 7, mixin 2, lwjgl 1, jdk 53, other 17  (1396 references)
fabric api: 7 members named — 4 served, 3 pending, 0 refused, 0 not known
  served   net.fabricmc.fabric.api.client.particle.v1.ParticleProviderRegistry#getInstance ()Lnet/fabricmc/fabric/api/client/particle/v1/ParticleProviderRegistry;
           note: a provider is registered here and called from the wrapped engine call; a type that never goes through createParticle is not seen
  served   net.fabricmc.fabric.api.event.Event#register (Ljava/lang/Object;)V
  served   net.fabricmc.fabric.api.particle.v1.FabricParticleTypes#simple (Z)Lnet/minecraft/core/particles/SimpleParticleType;
           note: the type is made by this runtime, not inserted into the client's particle registry — a provider reaches it because the engine's createParticle is wrapped, and `simple()` says so on the object
  served   net.fabricmc.loader.api.FabricLoader#getInstance ()Lnet/fabricmc/loader/api/FabricLoader;
  pending  net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback#EVENT Lnet/fabricmc/fabric/api/event/Event;
           the client builds its command tree in the compiled client and dispatches from it, and nothing in this runtime reaches that dispatcher, so a listener registered here is never called
  pending  net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents#END_CLIENT_TICK Lnet/fabricmc/fabric/api/event/Event;
           the client tick exists in the compiled client, but the wrapper that fires this event is not installed
  pending  net.fabricmc.fabric.api.resource.ResourceManagerHelper#get (Lnet/minecraft/server/packs/PackType;)Lnet/fabricmc/fabric/api/resource/ResourceManagerHelper;
           the helper exists and a listener can be registered on it, but the client reads its own packs: nothing calls the listener, so a mod's own resource files are not loaded
mixins: 12 honourable, 20 out of reach  (3 by splicing a marked call)
  ok   fabric.RegistrySyncManagerMixin#configureClient Inject @HEAD -> net.fabricmc.fabric.impl.registry.sync.RegistrySyncManager  [wraps at HEAD]
  ok   tint.DripParticleMixin#createParticle Inject @TAIL -> net.minecraft.client.particle.DripParticle$WaterFallProvider,net.minecraft.client.particle.DripParticle$WaterHangProvider,net.minecraft.client.particle.DripParticle$DripstoneWaterFallProvider,net.minecraft.client.particle.DripParticle$DripstoneWaterHangProvider  [wraps at TAIL]
  ok   WeatherDataMixin#isRaining Shadow -> net.minecraft.world.level.saveddata.WeatherData  [member lookup through the name table]
  ok   WeatherDataMixin#hookSetRaining Inject @HEAD -> net.minecraft.world.level.saveddata.WeatherData  [wraps at HEAD]
  NO   access.BlockDisplayAccessor#callSetBlockState Invoker -> net.minecraft.world.entity.Display$BlockDisplay  [adds callSetBlockState to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.DisplayAccessor#callSetTransformation Invoker -> net.minecraft.world.entity.Display  [adds callSetTransformation to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.DisplayAccessor#callSetTransformationInterpolationDuration Invoker -> net.minecraft.world.entity.Display  [adds callSetTransformationInterpolationDuration to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.DisplayAccessor#callSetTransformationInterpolationDelay Invoker -> net.minecraft.world.entity.Display  [adds callSetTransformationInterpolationDelay to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.NativeImageAccessor#getPixels Accessor -> com.mojang.blaze3d.platform.NativeImage  [adds getPixels to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.NativeImageAccessor#callCheckAllocated Invoker -> com.mojang.blaze3d.platform.NativeImage  [adds callCheckAllocated to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.ParticleAccessor#getX Accessor -> net.minecraft.client.particle.Particle  [adds getX to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.ParticleAccessor#getY Accessor -> net.minecraft.client.particle.Particle  [adds getY to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.ParticleAccessor#getZ Accessor -> net.minecraft.client.particle.Particle  [adds getZ to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.ParticleAccessor#getXd Accessor -> net.minecraft.client.particle.Particle  [adds getXd to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.ParticleAccessor#setXd Accessor -> net.minecraft.client.particle.Particle  [adds setXd to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.ParticleAccessor#getZd Accessor -> net.minecraft.client.particle.Particle  [adds getZd to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.ParticleAccessor#setZd Accessor -> net.minecraft.client.particle.Particle  [adds setZd to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  NO   access.ParticleEngineAccessor#callClearParticles Invoker -> net.minecraft.client.particle.ParticleEngine  [adds callClearParticles to the target class; the binder maps it through the accessor table, which needs the member it names in the name table]
  ok   render.ClientLevelMixin#hookDoAnimateTick Inject @TAIL -> net.minecraft.client.multiplayer.ClientLevel  [wraps at TAIL]
  ok   render.ClientLevelMixin#overridePrecipitation WrapOperation -> net.minecraft.client.multiplayer.ClientLevel  [call site 138267 is spliced (wrap)]
  NO   render.ClientLevelMixin#hookWeatherSounds Inject @FIELD -> net.minecraft.client.multiplayer.ClientLevel  [injects at FIELD, which is a call site inside a compiled method]
  NO   render.ClientLevelMixin#alterHeightmapPos WrapOperation -> net.minecraft.client.multiplayer.ClientLevel  [rewrites a call site inside a compiled method: spliceable where the build marked that call and the handler takes the receiver and its arguments, otherwise refused]
  NO   render.ClientLevelMixin#adjustRainVolume WrapOperation -> net.minecraft.client.multiplayer.ClientLevel  [rewrites a call site inside a compiled method: spliceable where the build marked that call and the handler takes the receiver and its arguments, otherwise refused]
  NO   render.ClientLevelMixin#tickRainParticles WrapOperation -> net.minecraft.client.multiplayer.ClientLevel  [rewrites a call site inside a compiled method: spliceable where the build marked that call and the handler takes the receiver and its arguments, otherwise refused]
  ok   render.ParticleEngineMixin#clearParticles Inject @HEAD -> net.minecraft.client.particle.ParticleEngine  [wraps at HEAD]
  NO   render.ParticleEngineMixin#onParticleSpawnCanceled Inject @INVOKE -> net.minecraft.client.particle.ParticleEngine  [handler asks for 2 values and the call offers 1 (the instance plus 0 arguments)]
  ok   render.SpriteLoaderMixin#stitch Inject @HEAD -> net.minecraft.client.renderer.texture.SpriteLoader  [wraps at HEAD]
  NO   render.SpriteLoaderMixin#registerWeatherParticleSprites ModifyExpressionValue -> net.minecraft.client.renderer.texture.SpriteLoader  [rewrites a call site inside a compiled method: spliceable where the build marked that call and the handler takes the receiver and its arguments, otherwise refused]
  ok   render.WeatherEffectRendererMixin#render Inject @HEAD -> net.minecraft.client.renderer.WeatherEffectRenderer  [wraps at HEAD]
  ok   render.WeatherEffectRendererMixin#cancelAddRainColumn WrapOperation -> net.minecraft.client.renderer.WeatherEffectRenderer  [call site 334804 is spliced (wrap)]
  ok   render.WeatherEffectRendererMixin#cancelAddSnowColumn WrapOperation -> net.minecraft.client.renderer.WeatherEffectRenderer  [call site 334804 is spliced (wrap)]
  ok   tint.WaterDropParticleMixin#pickSprite Inject @TAIL -> net.minecraft.client.particle.WaterDropParticle  [wraps at TAIL]
accessors: 11 mapped, 3 refused
  refused  access.DisplayAccessor#callSetTransformation(Lcom/mojang/math/Transformation;)V — the name table has no net.minecraft.world.entity.Display#setTransformation(Lcom/mojang/math/Transformation;)V, so the invoker has nothing to call
  refused  access.DisplayAccessor#callSetTransformationInterpolationDuration(I)V — the name table has no net.minecraft.world.entity.Display#setTransformationInterpolationDuration(I)V, so the invoker has nothing to call
  refused  access.DisplayAccessor#callSetTransformationInterpolationDelay(I)V — the name table has no net.minecraft.world.entity.Display#setTransformationInterpolationDelay(I)V, so the invoker has nothing to call
unresolved: 11 classes, 30 methods, 3 fields
  class net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback
  class net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents
  class net.fabricmc.fabric.api.client.particle.v1.ParticleProviderRegistry
  class net.fabricmc.fabric.api.event.Event
  class net.fabricmc.fabric.api.particle.v1.FabricParticleTypes
  class net.fabricmc.fabric.api.resource.ResourceManagerHelper
  class net.fabricmc.loader.api.FabricLoader
  class net.irisshaders.iris.api.v0.IrisApi
  method com.google.gson.Gson#toJson (Ljava/lang/Object;Ljava/lang/Appendable;)V
  method com.mojang.blaze3d.pipeline.RenderPipeline$Builder#withLocation (Lnet/minecraft/resources/Identifier;)Lcom/mojang/blaze3d/pipeline/RenderPipeline$Builder;
  method com.mojang.blaze3d.platform.NativeImage#format ()Lcom/mojang/blaze3d/platform/NativeImage$Format;
  method net.fabricmc.fabric.api.client.particle.v1.ParticleProviderRegistry#getInstance ()Lnet/fabricmc/fabric/api/client/particle/v1/ParticleProviderRegistry;
  method net.fabricmc.fabric.api.particle.v1.FabricParticleTypes#simple (Z)Lnet/minecraft/core/particles/SimpleParticleType;
  method net.fabricmc.fabric.api.resource.ResourceManagerHelper#get (Lnet/minecraft/server/packs/PackType;)Lnet/fabricmc/fabric/api/resource/ResourceManagerHelper;
  method net.fabricmc.loader.api.FabricLoader#getInstance ()Lnet/fabricmc/loader/api/FabricLoader;
  method net.irisshaders.iris.api.v0.IrisApi#getInstance ()Lnet/irisshaders/iris/api/v0/IrisApi;
  field net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback#EVENT Lnet/fabricmc/fabric/api/event/Event;
  field net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents#END_CLIENT_TICK Lnet/fabricmc/fabric/api/event/Event;
  field net.irisshaders.iris.api.v0.IrisProgram#PARTICLES_TRANSLUCENT Lnet/irisshaders/iris/api/v0/IrisProgram;
verdict: unresolved
accessors: 11 mapped, 3 refused
  refused  access.DisplayAccessor#callSetTransformation(Lcom/mojang/math/Transformation;)V — the name table has no net.minecraft.world.entity.Display#setTransformation(Lcom/mojang/math/Transformation;)V, so the invoker has nothing to call
  refused  access.DisplayAccessor#callSetTransformationInterpolationDuration(I)V — the name table has no net.minecraft.world.entity.Display#setTransformationInterpolationDuration(I)V, so the invoker has nothing to call
  refused  access.DisplayAccessor#callSetTransformationInterpolationDelay(I)V — the name table has no net.minecraft.world.entity.Display#setTransformationInterpolationDelay(I)V, so the invoker has nothing to call

## worldedit-forge-mc1.12.2-6.1.10-dist.jar
refused: no fabric.mod.json — this is a Forge 1.12 (mcmod.info) mod; tools/forgejs is the loader for that

## fabric-api-0.161.0+26.2.jar
fabric-api "Fabric API" 0.161.0+26.2  [*]
entrypoints: (none)
nested jars: 44
minecraft: ~26.2-
classes: 0
symbols: minecraft 0, fabric 0, mixin 0, lwjgl 0, jdk 0, other 0  (0 references)
error: no main or client entrypoint: a mod with nothing to run is not loadable
verdict: refused

## modmenu-20.0.3.jar
modmenu "Mod Menu" 20.0.3  [client]
entrypoints: com.terraformersmc.modmenu.ModMenu
  not run on a client: modmenu=com.terraformersmc.modmenu.ModMenuModMenuCompat
nested jars: 5
fabric api: fabric-key-mapping-api-v1, fabric-lifecycle-events-v1, fabric-resource-loader-v1, fabric-screen-api-v1
minecraft: >=26.2 <26.3-alpha.3
classes: 71
symbols: minecraft 68, fabric 13, mixin 0, lwjgl 0, jdk 69, other 29  (1338 references)
fabric api: 11 members named — 7 served, 2 pending, 2 refused, 0 not known
  served   net.fabricmc.fabric.api.event.Event#register (Ljava/lang/Object;)V
  served   net.fabricmc.loader.api.FabricLoader#getInstance ()Lnet/fabricmc/loader/api/FabricLoader;
  served   net.fabricmc.loader.api.SemanticVersion#parse (Ljava/lang/String;)Lnet/fabricmc/loader/api/SemanticVersion;
  served   net.fabricmc.loader.api.metadata.CustomValue$CvType#OBJECT Lnet/fabricmc/loader/api/metadata/CustomValue$CvType;
  served   net.fabricmc.loader.api.metadata.CustomValue$CvType#STRING Lnet/fabricmc/loader/api/metadata/CustomValue$CvType;
  served   net.fabricmc.loader.api.metadata.ModEnvironment#CLIENT Lnet/fabricmc/loader/api/metadata/ModEnvironment;
  served   net.fabricmc.loader.api.metadata.ModOrigin$Kind#PATH Lnet/fabricmc/loader/api/metadata/ModOrigin$Kind;
  pending  net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents#END_CLIENT_TICK Lnet/fabricmc/fabric/api/event/Event;
           the client tick exists in the compiled client, but the wrapper that fires this event is not installed
  pending  net.fabricmc.fabric.api.client.screen.v1.ScreenEvents#AFTER_INIT Lnet/fabricmc/fabric/api/event/Event;
           screens exist in the compiled client, but the wrapper that fires this event from them is not installed
  refused  net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper#registerKeyMapping (Lnet/minecraft/client/KeyMapping;)Lnet/minecraft/client/KeyMapping;
           registering a key binding needs an entry in the game key list, which the compiled client does not expose
  refused  net.fabricmc.fabric.api.client.screen.v1.Screens#getWidgets (Lnet/minecraft/client/gui/screens/Screen;)Ljava/util/List;
           the widget list of a screen is rebuilt by the compiled client each frame and is not exposed at runtime
  this mod's own code calls 2 of those, so it stops at the first of them however many of its mixins are honourable
mixins: 2 honourable, 6 out of reach  (1 by splicing a marked call)
  NO   MixinPauseScreen#insertModMenuIconButton Inject @MIXINEXTRAS:EXPRESSION -> net.minecraft.client.gui.screens.PauseScreen  [injects at MIXINEXTRAS:EXPRESSION, which is a call site inside a compiled method]
  NO   MixinPauseScreen#insertModMenuFullButton Inject @INVOKE -> net.minecraft.client.gui.screens.PauseScreen  [injects at INVOKE, which is a call site inside a compiled method]
  ok   MixinTitleScreen#getHorizontalPosition Shadow -> net.minecraft.client.gui.screens.TitleScreen  [member lookup through the name table]
  NO   MixinTitleScreen#adjustRealmsHeight ModifyArg -> net.minecraft.client.gui.screens.TitleScreen  [rewrites a call site inside a compiled method: spliceable where the build marked that call and the handler takes the receiver and its arguments, otherwise refused]
  NO   MixinTitleScreen#adjustAmountOfIconButtons Inject @MIXINEXTRAS:EXPRESSION -> net.minecraft.client.gui.screens.TitleScreen  [injects at MIXINEXTRAS:EXPRESSION, which is a call site inside a compiled method]
  NO   MixinTitleScreen#replaceInlinedConstant WrapOperation -> net.minecraft.client.gui.screens.TitleScreen  [handler asks for 6 values and the call offers 4 (the instance plus 3 arguments)]
  NO   MixinTitleScreen#addModMenuIconWidget Inject @MIXINEXTRAS:EXPRESSION -> net.minecraft.client.gui.screens.TitleScreen  [injects at MIXINEXTRAS:EXPRESSION, which is a call site inside a compiled method]
  ok   MixinTitleScreen#modifyModdedVersionString WrapOperation -> net.minecraft.client.gui.screens.TitleScreen  [call site 27227 is spliced (wrap)]
unresolved: 22 classes, 27 methods, 8 fields
  class com.google.common.collect.LinkedListMultimap
  class eu.pb4.placeholders.api.ParserContext
  class eu.pb4.placeholders.api.parsers.NodeParser
  class eu.pb4.placeholders.api.parsers.ParserBuilder
  class net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents
  class net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper
  class net.fabricmc.fabric.api.client.screen.v1.ScreenEvents
  class net.fabricmc.fabric.api.client.screen.v1.Screens
  method com.google.common.collect.LinkedListMultimap#create ()Lcom/google/common/collect/LinkedListMultimap;
  method com.google.common.collect.Multimaps#synchronizedListMultimap (Lcom/google/common/collect/ListMultimap;)Lcom/google/common/collect/ListMultimap;
  method com.google.common.hash.Hashing#sha512 ()Lcom/google/common/hash/HashFunction;
  method com.google.common.io.ByteSource#hash (Lcom/google/common/hash/HashFunction;)Lcom/google/common/hash/HashCode;
  method com.google.common.io.Files#asByteSource (Ljava/io/File;)Lcom/google/common/io/ByteSource;
  method com.google.gson.GsonBuilder#registerTypeHierarchyAdapter (Ljava/lang/Class;Ljava/lang/Object;)Lcom/google/gson/GsonBuilder;
  method com.google.gson.GsonBuilder#setFieldNamingPolicy (Lcom/google/gson/FieldNamingPolicy;)Lcom/google/gson/GsonBuilder;
  method com.google.gson.JsonObject#addProperty (Ljava/lang/String;Ljava/lang/Boolean;)V
  field net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents#END_CLIENT_TICK Lnet/fabricmc/fabric/api/event/Event;
  field net.fabricmc.fabric.api.client.screen.v1.ScreenEvents#AFTER_INIT Lnet/fabricmc/fabric/api/event/Event;
  field net.fabricmc.loader.api.metadata.CustomValue$CvType#OBJECT Lnet/fabricmc/loader/api/metadata/CustomValue$CvType;
  field net.fabricmc.loader.api.metadata.CustomValue$CvType#STRING Lnet/fabricmc/loader/api/metadata/CustomValue$CvType;
  field net.fabricmc.loader.api.metadata.ModEnvironment#CLIENT Lnet/fabricmc/loader/api/metadata/ModEnvironment;
  field net.fabricmc.loader.api.metadata.ModOrigin$Kind#PATH Lnet/fabricmc/loader/api/metadata/ModOrigin$Kind;
  field org.quiltmc.loader.api.ModContainer$BasicSourceType#NORMAL_FABRIC Lorg/quiltmc/loader/api/ModContainer$BasicSourceType;
  field org.quiltmc.loader.api.ModContainer$BasicSourceType#NORMAL_QUILT Lorg/quiltmc/loader/api/ModContainer$BasicSourceType;
verdict: unresolved

## placeholder-api-3.1.0-beta.1+26.2.jar
placeholder-api "Placeholder API" 3.1.0-beta.1+26.2  [*]
entrypoints: (none)
minecraft: >=26.2-
classes: 122
symbols: minecraft 114, fabric 3, mixin 0, lwjgl 0, jdk 49, other 7  (1607 references)
fabric api: 2 members named — 1 served, 0 pending, 0 refused, 1 not known
  served   net.fabricmc.loader.api.FabricLoader#getInstance ()Lnet/fabricmc/loader/api/FabricLoader;
  unknown  net.fabricmc.api.EnvType#CLIENT Lnet/fabricmc/api/EnvType;  (refused rather than stubbed)
  this mod's own code calls 1 of those, so it stops at the first of them however many of its mixins are honourable
error: no main or client entrypoint: a mod with nothing to run is not loadable
verdict: refused

## summary

AppleSkin-mc1.12-1.0.14.jar: 0 handlers — 0 honourable
appleskin-fabric-mc26.2-3.0.10.jar: 10 handlers — 10 honourable
fabric-api-0.161.0+26.2.jar: 0 handlers — 0 honourable
particlerain-4.0.4+26.2-fabric.jar: 32 handlers — NaN honourable
worldedit-forge-mc1.12.2-6.1.10-dist.jar: 0 handlers — 0 honourable
fabric-api-0.161.0+26.2.jar: 0 handlers — 0 honourable
modmenu-20.0.3.jar: 8 handlers — NaN honourable
placeholder-api-3.1.0-beta.1+26.2.jar: 0 handlers — 0 honourable

AppleSkin-mc1.12-1.0.14.jar               refused    -           no fabric.mod.json — this is a Forge 1.12 (mcmod.info) mod; tools/forgejs is the loader for that
appleskin-fabric-mc26.2-3.0.10.jar        wrappable  10/10 ok    fabric api 7/8 (1 pending)
fabric-api-0.161.0+26.2.jar               library    -           44 nested modules
particlerain-4.0.4+26.2-fabric.jar        blocked    20/32 ok (11/14 accessors)  fabric api 4/7 (3 pending)  Invoker, Invoker
worldedit-forge-mc1.12.2-6.1.10-dist.jar  refused    -           no fabric.mod.json — this is a Forge 1.12 (mcmod.info) mod; tools/forgejs is the loader for that
fabric-api-0.161.0+26.2.jar               library    -           44 nested modules
modmenu-20.0.3.jar                        blocked    1/8 ok      fabric api 7/11 (2 pending, 2 refused)  Inject, Inject
placeholder-api-3.1.0-beta.1+26.2.jar     library    -           fabric api 1/2 (1 not known)  no entrypoints

8 jars: 1 loadable (0 additive, 1 wrappable), 2 blocked, 3 libraries, 2 refused
50 mixin handlers: 31 honourable (62%), 19 out of reach
14 accessors: 11 mapped against this table, 3 refused
28 fabric-api members named: 19 served, 6 pending, 3 refused or not known

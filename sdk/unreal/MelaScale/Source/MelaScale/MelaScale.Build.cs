using UnrealBuildTool;

public class MelaScale : ModuleRules
{
	public MelaScale(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "DeveloperSettings", "Json" });
		PrivateDependencyModuleNames.AddRange(new string[] { "HTTP" });
	}
}

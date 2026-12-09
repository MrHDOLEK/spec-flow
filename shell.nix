let
  pkgs = import (fetchTarball {
    url = "https://github.com/NixOS/nixpkgs/archive/31ecbaca1bdefa45dffc409f0250bd8039ea0010.tar.gz";
    sha256 = "1lzqyss0pznfh3az0llsp4a7c8gqcyq8wf96fnl5cnh5b3lic6kn";
  }) { };
in
pkgs.mkShell {
  packages = [
    pkgs.nodejs_26
    pkgs.bash
    pkgs.zsh
    pkgs.git
    pkgs.jq
    pkgs.python3
    pkgs.perl
    pkgs.markdownlint-cli2
    pkgs.vale
  ] ++ pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.bubblewrap ];
}

#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")"
export JAVA_HOME="$(/usr/libexec/java_home -v 17)"
export PATH="$JAVA_HOME/bin:$HOME/.nvm/versions/node/v22.9.0/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
unset VOLCENGINE_ARK_API_KEY
if [[ ! -f build/stucore-preview/app.jar || ! -f build/stucore-preview/web/index.html || ! -f build/stucore-preview/start.mjs ]]; then
  echo '首次使用，正在构建预览。需要 JDK 17、Maven、Node 22.9+ 和 Python 3。'
  bash scripts/preview/build.sh
fi
cd build/stucore-preview
if [[ "${1:-}" == "--ai" ]]; then
  printf '真实模型可能产生费用，仅使用脱敏材料。方舟 API Key（隐藏输入，回车跳过） '
  IFS= read -rs VOLCENGINE_ARK_API_KEY
  printf '\n'
  export VOLCENGINE_ARK_API_KEY
fi
echo '正在启动本地测试版，登录检查通过后会自动打开网页。'
exec node start.mjs

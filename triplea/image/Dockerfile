# The Java side of a game on TripleA's engine, for Cloudflare Containers: a stock Java 25 runtime, our built web host
# (TripleA's engine with our own module, game-app/web-host in the TripleA copy) and the two rules files. Nothing else goes
# in: a game's save lives in its room and comes in through the door. triplea/image/make.mjs puts lib/ and rules/
# beside this file.
FROM eclipse-temurin:25-jre
RUN useradd --system --no-create-home gf && mkdir -p /work/tmp && chown -R gf /work
COPY lib/ /opt/gf/lib/
COPY rules/ /opt/gf/rules/
USER gf
EXPOSE 8080
# The door listens on every address of the container: nothing but the game's own room can reach it, and it has no way
# out to the internet. Half of the container's memory is the heap's.
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=50", "-Djava.io.tmpdir=/work/tmp", "-cp", "/opt/gf/lib/*", "org.globalfront.webhost.WebHostMain", "--work", "/work", "--port", "8080", "--bind", "0.0.0.0"]

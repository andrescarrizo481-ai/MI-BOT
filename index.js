require("./keep_alive");

const { 
    Client, GatewayIntentBits, Partials, ActionRowBuilder, ButtonBuilder, ButtonStyle, Events, 
    SlashCommandBuilder, REST, Routes, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, InteractionType 
} = require("discord.js");

const express = require('express');
const app = express();

app.get("/", (req, res) => {
  res.send("Bot activo ✅");
});

app.listen(3000, () => {
  console.log("Servidor web corriendo en el puerto 3000");
});

require('dotenv').config();
const TOKEN = process.env.TOKEN;

const OWNER_ROLE_NAME = "Owner 💎";
const RESEÑAS_ENTREGADAS_CHANNEL_ID = "1405689021669183609";
const TICKET_CATEGORY_ID = "1393214350688391188"; // ID de la categoría donde se crearán los tickets

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers
    ],
    partials: [Partials.Channel],
});

const reseñasDisponibles = [];
const ticketsAbiertos = new Map();
const reseñasEntregadas = [];

client.once(Events.ClientReady, async () => {
    console.log(`✅ Bot conectado como ${client.user.tag}`);

    const commands = [
        new SlashCommandBuilder()
            .setName("agregar_reseña")
            .setDescription("Agrega una reseña para entregar a usuarios")
            .addStringOption(option => option.setName("texto").setDescription("Texto de la reseña").setRequired(true))
            .toJSON(),

        new SlashCommandBuilder()
            .setName("reseñas")
            .setDescription("Muestra todas las reseñas que un usuario ha entregado")
            .addUserOption(option => option.setName("usuario").setDescription("Usuario para ver sus reseñas").setRequired(true))
            .toJSON(),

        new SlashCommandBuilder()
            .setName("reseñas_guardadas")
            .setDescription("Muestra todas las reseñas agregadas con /agregar_reseña que aún no se entregaron")
            .toJSON(),

        new SlashCommandBuilder()
            .setName("eliminar_reseña")
            .setDescription("Elimina una reseña previamente agregada")
            .addStringOption(option => option.setName("texto").setDescription("Texto de la reseña a eliminar").setRequired(true))
            .toJSON(),

        new SlashCommandBuilder()
            .setName("eliminar_reseña_entregada")
            .setDescription("Elimina una reseña ya entregada de un usuario")
            .addUserOption(option => option.setName("usuario").setDescription("Usuario que entregó la reseña").setRequired(true))
            .addStringOption(option => option.setName("reseña").setDescription("Texto exacto de la reseña").setRequired(true))
            .toJSON()
    ];

    const rest = new REST({ version: '10' }).setToken(TOKEN);
    await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
    console.log("Comandos registrados globalmente");
});

// Comando !ticket (solo Owner)
client.on(Events.MessageCreate, async message => {
    if (message.author.bot) return;
    if (!message.member.roles.cache.some(role => role.name === OWNER_ROLE_NAME)) return;

    if (message.content === "!ticket") {
        const row = new ActionRowBuilder()
            .addComponents(
                new ButtonBuilder().setCustomId("resena").setLabel("🤑Reseñas").setStyle(ButtonStyle.Primary),
                new ButtonBuilder().setCustomId("soporte").setLabel("🛒COMPRAR").setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId("alianza").setLabel("👥Partner").setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId("postulaciones").setLabel("⁉️Reportes/Dudas").setStyle(ButtonStyle.Danger)
            );

        const embed = new EmbedBuilder()
            .setTitle("RESEÑAS FÁCILES 💸")
            .setDescription("Crea un ticket y pide tus reseñas para ganar dinero de manera rápida y muy fácil.\n\nPuedes abrir ticket también para cualquier reporte en el servidor, pedir partner o dudas sobre este. Puedes comprar tus productos y servicios también, disponemos de todo.")
            .setColor("Blue");

        await message.channel.send({ embeds: [embed], components: [row] });
        await message.delete();
    }
});

// Crear tickets genéricos
async function crearTicketGenerico(interaction, tipo) {
    const guild = interaction.guild;
    const userId = interaction.user.id;

    const yaTieneTicket = Array.from(ticketsAbiertos.values()).some(t => t.userId === userId && t.tipo === tipo);
    if (yaTieneTicket) {
        await interaction.reply({ content: `❌ Ya tienes un ticket de ${tipo} abierto.`, ephemeral: true });
        return;
    }

    const ticketChannel = await guild.channels.create({
        name: `ticket-${tipo.toLowerCase()}-${interaction.user.username}`,
        type: 0,
        parent: TICKET_CATEGORY_ID,
        permissionOverwrites: [
            { id: guild.roles.everyone, deny: ['ViewChannel'] },
            { id: userId, allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory'] },
            { id: client.user.id, allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'ManageChannels'] }
        ]
    });

    ticketsAbiertos.set(ticketChannel.id, { userId, tipo });

    const ownerRole = guild.roles.cache.find(r => r.name === OWNER_ROLE_NAME);
    const mention = ownerRole ? `<@&${ownerRole.id}>` : "";

    let mensaje = "";
    switch(tipo) {
        case "Soporte": mensaje = `🛠 Hola <@${userId}>, este es tu ticket de **Soporte**. ${mention} te atenderá pronto.`; break;
        case "Alianza": mensaje = `🤝 Hola <@${userId}>, este es tu ticket de **Alianza**. ${mention} revisará tu solicitud.`; break;
        case "Postulaciones": mensaje = `📝 Hola <@${userId}>, este es tu ticket de **Postulaciones**. ${mention} evaluará tu postulación.`; break;
        case "Comprar": mensaje = `🛒 Hola <@${userId}>, este es tu ticket de **Compras**. ${mention} te ayudará con tu compra.`; break;
    }

    await ticketChannel.send({ content: mensaje });
    await interaction.reply({ content: `✅ Se ha creado tu ticket: ${ticketChannel}`, ephemeral: true });
}

// Crear ticket de reseña
async function crearTicketResena(interaction) {
    const guild = interaction.guild;
    const userId = interaction.user.id;

    const yaTieneTicket = Array.from(ticketsAbiertos.values()).some(t => t.userId === userId && t.tipo === "Reseña");
    if (yaTieneTicket) {
        await interaction.reply({ content: "❌ Ya tienes un ticket de reseña abierto.", ephemeral: true });
        return;
    }

    const reseña = reseñasDisponibles[Math.floor(Math.random() * reseñasDisponibles.length)];
    if (!reseña) {
        await interaction.reply({ content: "❌ No hay reseñas disponibles.", ephemeral: true });
        return;
    }

    const ticketChannel = await guild.channels.create({
        name: `ticket-reseña-${interaction.user.username}`,
        type: 0,
        parent: TICKET_CATEGORY_ID,
        permissionOverwrites: [
            { id: guild.roles.everyone, deny: ['ViewChannel'] },
            { id: userId, allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory'] },
            { id: client.user.id, allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'ManageChannels'] }
        ]
    });

    ticketsAbiertos.set(ticketChannel.id, { userId, tipo: "Reseña", reseña });

    const ownerRole = guild.roles.cache.find(r => r.name === OWNER_ROLE_NAME);
    const mention = ownerRole ? `<@&${ownerRole.id}>` : "";

    const entregarRow = new ActionRowBuilder()
        .addComponents(new ButtonBuilder().setCustomId("entregar_reseña").setLabel("Entregar Reseña").setStyle(ButtonStyle.Success));

    await ticketChannel.send({ 
        content: `📄 Hola <@${userId}>! Esta es tu reseña asignada:\n"${reseña}"\n${mention}\n⚠️ Este ticket se cerrará automáticamente al entregar la reseña. Si deseas otra, abre un nuevo ticket.`, 
        components: [entregarRow] 
    });

    await interaction.reply({ content: `✅ Se ha creado tu ticket: ${ticketChannel}`, ephemeral: true });
}

// Manejo de interacciones
client.on(Events.InteractionCreate, async interaction => {

    if (interaction.isButton()) {
        if (interaction.customId === "resena") await crearTicketResena(interaction);
        else if (interaction.customId === "soporte") await crearTicketGenerico(interaction, "Comprar");
        else if (interaction.customId === "alianza") await crearTicketGenerico(interaction, "Alianza");
        else if (interaction.customId === "postulaciones") await crearTicketGenerico(interaction, "Postulaciones");
        else if (interaction.customId === "entregar_reseña") {
            const modal = new ModalBuilder().setCustomId("modal_entregar_reseña").setTitle("Entregar Reseña");
            const input = new TextInputBuilder().setCustomId("link_reseña").setLabel("Ingresa el link de tu reseña").setStyle(TextInputStyle.Short).setPlaceholder("https://ejemplo.com/reseña").setRequired(true);
            modal.addComponents(new ActionRowBuilder().addComponents(input));
            await interaction.showModal(modal);
        }
    }

    else if (interaction.type === InteractionType.ModalSubmit) {
        if (interaction.customId === "modal_entregar_reseña") {
            const ticket = ticketsAbiertos.get(interaction.channel.id);
            if (!ticket) return;

            const link = interaction.fields.getTextInputValue("link_reseña");
            const logChannel = interaction.guild.channels.cache.get(RESEÑAS_ENTREGADAS_CHANNEL_ID);
            if (!logChannel) {
                await interaction.reply({ content: "❌ No se encontró el canal de reseñas entregadas.", ephemeral: true });
                return;
            }

            const embed = new EmbedBuilder()
                .setTitle("Reseña entregada")
                .addFields(
                    { name: "Usuario", value: `<@${ticket.userId}>` },
                    { name: "Reseña", value: ticket.reseña },
                    { name: "Link", value: link },
                    { name: "Fecha", value: new Date().toLocaleString() }
                )
                .setColor("Green");

            await logChannel.send({ embeds: [embed] });
            await interaction.reply({ content: "✅ Reseña entregada correctamente.", ephemeral: true });

            reseñasEntregadas.push({ userId: ticket.userId, reseña: ticket.reseña, link, fecha: new Date() });
            const index = reseñasDisponibles.indexOf(ticket.reseña);
            if (index > -1) reseñasDisponibles.splice(index, 1);

            // Cerrar ticket automáticamente y avisar por DM
            ticketsAbiertos.delete(interaction.channel.id);
            try {
                const usuario = await client.users.fetch(ticket.userId);
                await usuario.send(`✅ Tu reseña "${ticket.reseña}" ha sido registrada correctamente y el ticket se cerró automáticamente. Si deseas otra reseña, abre un nuevo ticket.`);
            } catch (err) {
                console.log("No se pudo enviar DM al usuario:", err);
            }
            await interaction.channel.send("🔒 El ticket se ha cerrado automáticamente.");
            await interaction.channel.delete();
        }
    }

    else if (interaction.isChatInputCommand()) {
        if (!interaction.member.roles.cache.some(role => role.name === OWNER_ROLE_NAME)) {
            await interaction.reply({ content: "❌ Solo el rol Owner 💎 puede usar este comando.", ephemeral: true });
            return;
        }

        if (interaction.commandName === "agregar_reseña") {
            const texto = interaction.options.getString("texto");
            if (!reseñasDisponibles.includes(texto)) {
                reseñasDisponibles.push(texto);
                await interaction.reply({ content: "✅ Reseña agregada correctamente.", ephemeral: true });
            } else {
                await interaction.reply({ content: "❌ Esta reseña ya existe.", ephemeral: true });
            }
        }

        else if (interaction.commandName === "eliminar_reseña") {
            const texto = interaction.options.getString("texto");
            const index = reseñasDisponibles.indexOf(texto);
            if (index > -1) {
                reseñasDisponibles.splice(index, 1);
                await interaction.reply({ content: `✅ La reseña ha sido eliminada correctamente.`, ephemeral: true });
            } else {
                await interaction.reply({ content: `❌ No se encontró la reseña especificada.`, ephemeral: true });
            }
        }

        else if (interaction.commandName === "reseñas") {
            const user = interaction.options.getUser("usuario");
            const entregadas = reseñasEntregadas.filter(r => r.userId === user.id);
            if (entregadas.length === 0) {
                await interaction.reply({ content: `❌ El usuario <@${user.id}> no ha entregado ninguna reseña.`, ephemeral: true });
                return;
            }

            const embed = new EmbedBuilder().setTitle(`Reseñas entregadas por ${user.username}`).setColor("Blue");
            entregadas.forEach((r, i) => embed.addFields({ name: `#${i + 1}`, value: `"${r.reseña}"\nLink: ${r.link}\nFecha: ${r.fecha.toLocaleString()}` }));
            await interaction.reply({ embeds: [embed], ephemeral: true });
        }

        else if (interaction.commandName === "reseñas_guardadas") {
            if (reseñasDisponibles.length === 0) {
                await interaction.reply({ content: "❌ No hay reseñas guardadas disponibles.", ephemeral: true });
                return;
            }

            const embed = new EmbedBuilder().setTitle("Reseñas guardadas disponibles").setColor("Orange");
            reseñasDisponibles.forEach((r, i) => embed.addFields({ name: `#${i + 1}`, value: r }));
            await interaction.reply({ embeds: [embed], ephemeral: true });
        }

        else if (interaction.commandName === "eliminar_reseña_entregada") {
            const user = interaction.options.getUser("usuario");
            const texto = interaction.options.getString("reseña");

            const index = reseñasEntregadas.findIndex(r => r.userId === user.id && r.reseña === texto);
            if (index > -1) {
                reseñasEntregadas.splice(index, 1);
                await interaction.reply({ content: `✅ Se eliminó la reseña entregada de <@${user.id}> correctamente.`, ephemeral: true });
            } else {
                await interaction.reply({ content: `❌ No se encontró la reseña entregada especificada para <@${user.id}>.`, ephemeral: true });
            }
        }
    }
});

client.login(TOKEN);